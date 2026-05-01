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

  /** Delete metadata row + Storage object. Optimistic. */
  async function remove(file: FileRecord) {
    if (!file.parent_type || !file.parent_id) {
      // Workspace-level file (no per-parent cache to update). Just delete.
      await supabase.storage.from(BUCKET).remove([file.storage_path])
      const { error: err } = await supabase.from('files').delete().eq('id', file.id)
      if (err) throw err
      return
    }
    const k = parentKey(file.parent_type, file.parent_id)
    const previous = byParent.value
    const list = previous[k] ?? []
    byParent.value = { ...previous, [k]: list.filter((f) => f.id !== file.id) }

    const { error: dbErr } = await supabase.from('files').delete().eq('id', file.id)
    if (dbErr) {
      byParent.value = previous
      throw dbErr
    }
    // Storage delete is best-effort — even if it fails, the metadata is gone.
    await supabase.storage.from(BUCKET).remove([file.storage_path])
  }

  /**
   * Sign a Storage URL good for the given seconds (default 1h). Used for
   * <img>, <video>, <a download> rendering in the dropzone preview.
   */
  async function signedUrl(storagePath: string, expiresIn = 3600): Promise<string | null> {
    const { data, error: err } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(storagePath, expiresIn)
    if (err) {
      console.error('[files] createSignedUrl failed:', err)
      return null
    }
    return data?.signedUrl ?? null
  }

  function reset() {
    byParent.value = {}
    loading.value = false
    error.value = null
  }

  // ----- Realtime apply (called by useWorkspaceRealtime) -----
  // Files cache is keyed by (parent_type, parent_id). Ignore events for
  // workspace-level files (parent_type/parent_id null) — those land on
  // a future Files page that doesn't exist yet.

  function applyRealtimeInsert(row: FileRecord) {
    if (!row.parent_type || !row.parent_id) return
    const k = parentKey(row.parent_type, row.parent_id)
    const existing = byParent.value[k] ?? []
    if (existing.some((f) => f.id === row.id)) return
    byParent.value = {
      ...byParent.value,
      [k]: existing.concat([row]),
    }
  }

  function applyRealtimeUpdate(row: FileRecord) {
    if (!row.parent_type || !row.parent_id) return
    const k = parentKey(row.parent_type, row.parent_id)
    const existing = byParent.value[k]
    if (!existing) return
    byParent.value = {
      ...byParent.value,
      [k]: existing.map((f) => (f.id === row.id ? row : f)),
    }
  }

  function applyRealtimeDelete(id: string) {
    const next: Record<string, FileRecord[]> = {}
    let changed = false
    for (const [k, list] of Object.entries(byParent.value)) {
      const filtered = list.filter((f) => f.id !== id)
      if (filtered.length !== list.length) changed = true
      next[k] = filtered
    }
    if (changed) byParent.value = next
  }

  return {
    byParent,
    loading,
    error,
    listFor,
    loadFor,
    upload,
    remove,
    signedUrl,
    reset,
    applyRealtimeInsert,
    applyRealtimeUpdate,
    applyRealtimeDelete,
  }
})
