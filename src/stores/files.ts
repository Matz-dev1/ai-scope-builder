import { computed, ref, shallowRef, type ComputedRef } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'

/**
 * Files are polymorphic via parent_type / parent_id (mirrors comments).
 * NULL parent_type = workspace-level file (a future "Files" page).
 * 'task' / 'pin' / 'ai_message' / 'page' = attached to that record.
 */
export type FileParentType = 'task' | 'pin' | 'ai_message' | 'page'

export interface FileRecord {
  id: string
  workspace_id: string
  uploaded_by: string | null
  storage_path: string
  mime: string | null
  size_bytes: number | null
  parent_type: FileParentType | null
  parent_id: string | null
  created_at: string
}

const BUCKET = 'workspace-files'

function parentKey(parent_type: FileParentType, parent_id: string) {
  return `${parent_type}:${parent_id}`
}

/**
 * Pulls the file extension from a name, defaulting to "bin" if there
 * isn't one. Handles dotfiles (`.gitignore` -> "bin"), multi-dot names
 * (`archive.tar.gz` -> "gz"), and plain names.
 */
function extOf(name: string): string {
  const idx = name.lastIndexOf('.')
  if (idx <= 0 || idx === name.length - 1) return 'bin'
  return name.slice(idx + 1).toLowerCase()
}

export const useFilesStore = defineStore('files', () => {
  const byParent = shallowRef<Record<string, FileRecord[]>>({})
  /** Workspace-wide cache for the "Files" section. Separate from
   * byParent because the section pulls every file in a workspace
   * regardless of parent_type, and we don't want one query
   * stomping per-parent caches that FileDropzone is reading. */
  const byWorkspace = shallowRef<Record<string, FileRecord[]>>({})
  const loading = ref(false)
  const error = ref<string | null>(null)

  function listFor(parent_type: FileParentType, parent_id: string): ComputedRef<FileRecord[]> {
    return computed(() => byParent.value[parentKey(parent_type, parent_id)] ?? [])
  }

  async function loadFor(parent_type: FileParentType, parent_id: string) {
    loading.value = true
    error.value = null

    const { data, error: err } = await supabase
      .from('files')
      .select('*')
      .eq('parent_type', parent_type)
      .eq('parent_id', parent_id)
      .order('created_at', { ascending: true })

    if (err) {
      error.value = err.message
    } else {
      byParent.value = {
        ...byParent.value,
        [parentKey(parent_type, parent_id)]: (data ?? []) as FileRecord[],
      }
    }
    loading.value = false
  }

  /**
   * Load every file in a workspace, newest first. Backs the Files
   * section's flat browse view. Idempotent — re-running just
   * refreshes the cache.
   *
   * RLS gates which files come back per user (clients only see
   * files in workspaces they have access to, naturally).
   */
  async function loadAllForWorkspace(workspaceId: string) {
    loading.value = true
    error.value = null

    const { data, error: err } = await supabase
      .from('files')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })

    if (err) {
      error.value = err.message
    } else {
      byWorkspace.value = {
        ...byWorkspace.value,
        [workspaceId]: (data ?? []) as FileRecord[],
      }
    }
    loading.value = false
  }

  /**
   * Upload a single file. Two-step:
   *  1. Upload bytes to Storage at <workspace_id>/<file_id>.<ext>.
   *  2. Insert metadata row in public.files with the same id.
   * RLS on storage.objects checks the first path segment matches an
   * owned workspace (see migration 0003_storage_rls.sql).
   */
  async function upload(
    file: File,
    target: { workspaceId: string; parentType: FileParentType; parentId: string },
  ): Promise<FileRecord> {
    const fileId = crypto.randomUUID()
    const ext = extOf(file.name)
    const storagePath = `${target.workspaceId}/${fileId}.${ext}`

    const { error: uploadErr } = await supabase.storage.from(BUCKET).upload(storagePath, file, {
      contentType: file.type || undefined,
      upsert: false,
    })

    if (uploadErr) throw uploadErr

    const { data: userResp } = await supabase.auth.getUser()
    const uploadedBy = userResp.user?.id ?? null

    const row = {
      id: fileId,
      workspace_id: target.workspaceId,
      uploaded_by: uploadedBy,
      storage_path: storagePath,
      mime: file.type || null,
      size_bytes: file.size,
      parent_type: target.parentType,
      parent_id: target.parentId,
    }

    const { data, error: err } = await supabase
      .from('files')
      .insert(row)
      .select()
      .single<FileRecord>()

    if (err) {
      // Rollback the orphaned storage object so we don't pay for ghosts.
      await supabase.storage.from(BUCKET).remove([storagePath])
      throw err
    }
    if (!data) throw new Error('Insert returned no row')

    const fresh: FileRecord = data as FileRecord
    const k = parentKey(target.parentType, target.parentId)
    const existing = byParent.value[k] ?? []
    byParent.value = {
      ...byParent.value,
      [k]: existing.concat([fresh]),
    }
    return fresh
  }

  /** Delete metadata row + Storage object. Optimistic on both
   * byParent (if applicable) and byWorkspace caches. */
  async function remove(file: FileRecord) {
    const previousByParent = byParent.value
    const previousByWorkspace = byWorkspace.value

    // Optimistic: drop from byParent if it's there.
    if (file.parent_type && file.parent_id) {
      const k = parentKey(file.parent_type, file.parent_id)
      const list = previousByParent[k] ?? []
      byParent.value = { ...previousByParent, [k]: list.filter((f) => f.id !== file.id) }
    }
    // Optimistic: drop from byWorkspace if it's there.
    const wsList = previousByWorkspace[file.workspace_id]
    if (wsList) {
      byWorkspace.value = {
        ...previousByWorkspace,
        [file.workspace_id]: wsList.filter((f) => f.id !== file.id),
      }
    }

    const { error: dbErr } = await supabase.from('files').delete().eq('id', file.id)
    if (dbErr) {
      byParent.value = previousByParent
      byWorkspace.value = previousByWorkspace
      throw dbErr
    }
    // Storage delete is best-effort — even if it fails, the metadata is gone.
    await supabase.storage.from(BUCKET).remove([file.storage_path])
  }

  /**
   * Sign a Storage URL good for the given seconds (default 1h). Used for
   * <img>, <video>, <a download> rendering in the dropzone preview.
   *
   * When `downloadName` is supplied, the signed URL is decorated with
   * `?download=<name>` which tells Supabase Storage to set
   * `Content-Disposition: attachment; filename=...`. Browsers honour
   * the `<a download>` attribute on cross-origin URLs only when the
   * server returns that header, so this is required for the Files
   * section's "Download" button to actually save instead of opening
   * the file inline in a new tab.
   */
  async function signedUrl(
    storagePath: string,
    expiresIn = 3600,
    downloadName?: string,
  ): Promise<string | null> {
    const { data, error: err } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(
        storagePath,
        expiresIn,
        downloadName ? { download: downloadName } : undefined,
      )
    if (err) {
      console.error('[files] createSignedUrl failed:', err)
      return null
    }
    return data?.signedUrl ?? null
  }

  function reset() {
    byParent.value = {}
    byWorkspace.value = {}
    loading.value = false
    error.value = null
  }

  // ----- Realtime apply (called by useWorkspaceRealtime) -----
  // Files cache has two views:
  //  - byParent: scoped to (parent_type, parent_id) for FileDropzone.
  //  - byWorkspace: flat workspace list for FilesSection.
  // Events update both caches when applicable. Workspace-level files
  // (NULL parent_type/parent_id) skip the byParent update but still
  // flow into byWorkspace so they show up in the section's list.

  function applyRealtimeInsert(row: FileRecord) {
    // byParent
    if (row.parent_type && row.parent_id) {
      const k = parentKey(row.parent_type, row.parent_id)
      const existing = byParent.value[k] ?? []
      if (!existing.some((f) => f.id === row.id)) {
        byParent.value = { ...byParent.value, [k]: existing.concat([row]) }
      }
    }
    // byWorkspace
    const wsList = byWorkspace.value[row.workspace_id]
    if (wsList && !wsList.some((f) => f.id === row.id)) {
      byWorkspace.value = {
        ...byWorkspace.value,
        // Newest-first to match loadAllForWorkspace's ordering.
        [row.workspace_id]: [row].concat(wsList),
      }
    }
  }

  function applyRealtimeUpdate(row: FileRecord) {
    // byParent
    if (row.parent_type && row.parent_id) {
      const k = parentKey(row.parent_type, row.parent_id)
      const existing = byParent.value[k]
      if (existing) {
        byParent.value = {
          ...byParent.value,
          [k]: existing.map((f) => (f.id === row.id ? row : f)),
        }
      }
    }
    // byWorkspace
    const wsList = byWorkspace.value[row.workspace_id]
    if (wsList) {
      byWorkspace.value = {
        ...byWorkspace.value,
        [row.workspace_id]: wsList.map((f) => (f.id === row.id ? row : f)),
      }
    }
  }

  function applyRealtimeDelete(id: string) {
    // byParent
    let changedByParent = false
    const nextByParent: Record<string, FileRecord[]> = {}
    for (const [k, list] of Object.entries(byParent.value)) {
      const filtered = list.filter((f) => f.id !== id)
      if (filtered.length !== list.length) changedByParent = true
      nextByParent[k] = filtered
    }
    if (changedByParent) byParent.value = nextByParent

    // byWorkspace
    let changedByWs = false
    const nextByWs: Record<string, FileRecord[]> = {}
    for (const [k, list] of Object.entries(byWorkspace.value)) {
      const filtered = list.filter((f) => f.id !== id)
      if (filtered.length !== list.length) changedByWs = true
      nextByWs[k] = filtered
    }
    if (changedByWs) byWorkspace.value = nextByWs
  }

  return {
    byParent,
    byWorkspace,
    loading,
    error,
    listFor,
    loadFor,
    loadAllForWorkspace,
    upload,
    remove,
    signedUrl,
    reset,
    applyRealtimeInsert,
    applyRealtimeUpdate,
    applyRealtimeDelete,
  }
})
