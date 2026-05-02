/**
 * RLS boundary tests.
 *
 * Single file (vs one per table) so the two-user/two-workspace
 * fixture is provisioned exactly once for the whole suite. Each
 * describe block targets one table; each test asserts a specific
 * cross-workspace boundary holds.
 *
 * Failure mode: if RLS leaks (e.g. someone drops a policy in a
 * future migration), the affected test fails loudly with the
 * exact table + boundary that broke.
 *
 * Test users + workspaces are namespaced (vitest-${rand}) so
 * concurrent runs don't collide. afterAll deletes the users;
 * cascade cleans the rest.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  makeServiceClient,
  setupTwoUsersTwoWorkspaces,
  teardown,
  type TwoUserFixture,
} from '../helpers/fixtures'

let fix: TwoUserFixture

beforeAll(async () => {
  const service = makeServiceClient()
  fix = await setupTwoUsersTwoWorkspaces(service)
})

afterAll(async () => {
  if (fix) {
    await teardown(fix.service, [fix.alice.id, fix.bob.id])
  }
})

// ============================================================================
// tasks
// ============================================================================
describe('RLS: tasks', () => {
  it("bob can't read alice's-only-workspace tasks (V is owned by bob)", async () => {
    // Seed a task in workspace V (bob's). Alice has no access.
    const { data: task } = await fix.service
      .from('tasks')
      .insert({ workspace_id: fix.workspaceVId, title: 'V-private', status: 'idea' })
      .select()
      .single()
    expect(task).toBeTruthy()

    // Alice's anon client should see nothing.
    const { data, error } = await fix.alice.client.from('tasks').select('*').eq('id', task!.id)
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it("alice can't insert a task into bob's workspace V", async () => {
    const { data, error } = await fix.alice.client
      .from('tasks')
      .insert({ workspace_id: fix.workspaceVId, title: 'cross-ws', status: 'idea' })
      .select()
    // Either RLS denies (error) or the insert returns 0 rows.
    expect(error !== null || (data?.length ?? 0) === 0).toBe(true)
  })
})

// ============================================================================
// pages
// ============================================================================
describe('RLS: pages', () => {
  it("bob can't read alice's-only page in V (he's not invited to V)", async () => {
    const { data: page } = await fix.service
      .from('pages')
      .insert({ workspace_id: fix.workspaceVId, title: 'V-page' })
      .select()
      .single()
    expect(page).toBeTruthy()

    const { data, error } = await fix.alice.client.from('pages').select('*').eq('id', page!.id)
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it("alice can't create a page in bob's workspace V", async () => {
    const { data, error } = await fix.alice.client
      .from('pages')
      .insert({ workspace_id: fix.workspaceVId, title: 'cross-page' })
      .select()
    expect(error !== null || (data?.length ?? 0) === 0).toBe(true)
  })
})

// ============================================================================
// comments
// ============================================================================
describe('RLS: comments', () => {
  let bobsCommentInWId: string

  it('bob (invited to W) CAN insert a comment in W', async () => {
    // Seed a parent task in W.
    const { data: task } = await fix.service
      .from('tasks')
      .insert({ workspace_id: fix.workspaceWId, title: 'W-task' })
      .select()
      .single()
    expect(task).toBeTruthy()

    const { data, error } = await fix.bob.client
      .from('comments')
      .insert({
        workspace_id: fix.workspaceWId,
        parent_type: 'task',
        parent_id: task!.id,
        author_id: fix.bob.id,
        body: { type: 'doc', content: [{ type: 'paragraph' }] },
      })
      .select()
      .single()
    expect(error).toBeNull()
    expect(data).toBeTruthy()
    bobsCommentInWId = data!.id
  })

  it("alice can't update bob's comment (only the author can)", async () => {
    const { data, error } = await fix.alice.client
      .from('comments')
      .update({ body: { type: 'doc', content: [{ type: 'paragraph' }] } })
      .eq('id', bobsCommentInWId)
      .select()
    expect(error !== null || (data?.length ?? 0) === 0).toBe(true)
  })

  it("alice can't insert a comment with author_id forged as bob", async () => {
    const { data: task } = await fix.service
      .from('tasks')
      .insert({ workspace_id: fix.workspaceWId, title: 'forge-target' })
      .select()
      .single()
    const { data, error } = await fix.alice.client
      .from('comments')
      .insert({
        workspace_id: fix.workspaceWId,
        parent_type: 'task',
        parent_id: task!.id,
        author_id: fix.bob.id, // not auth.uid()
        body: { type: 'doc', content: [{ type: 'paragraph' }] },
      })
      .select()
    expect(error !== null || (data?.length ?? 0) === 0).toBe(true)
  })
})

// ============================================================================
// files
// ============================================================================
describe('RLS: files', () => {
  it("bob can't read file metadata in workspace V (V isn't his)", async () => {
    // V is bob's, so this isn't actually a cross-test for bob — flip it.
    // Alice can't read files in V.
    const { data: file } = await fix.service
      .from('files')
      .insert({
        workspace_id: fix.workspaceVId,
        storage_path: `${fix.workspaceVId}/not-real.txt`,
        parent_type: 'task',
        parent_id: fix.workspaceVId, // dummy parent
        size_bytes: 0,
      })
      .select()
      .single()
    expect(file).toBeTruthy()

    const { data, error } = await fix.alice.client.from('files').select('*').eq('id', file!.id)
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it("alice can't delete a file owned by bob in V (not owner, not uploader)", async () => {
    const { data: file } = await fix.service
      .from('files')
      .insert({
        workspace_id: fix.workspaceVId,
        storage_path: `${fix.workspaceVId}/another.txt`,
        parent_type: 'task',
        parent_id: fix.workspaceVId,
        size_bytes: 0,
        uploaded_by: fix.bob.id,
      })
      .select()
      .single()
    expect(file).toBeTruthy()

    const { data, error } = await fix.alice.client
      .from('files')
      .delete()
      .eq('id', file!.id)
      .select()
    expect(error !== null || (data?.length ?? 0) === 0).toBe(true)
  })
})

// ============================================================================
// notifications
// ============================================================================
describe('RLS: notifications', () => {
  it("alice can't read bob's notifications", async () => {
    // Insert a notification targeted at bob via service.
    const { data: notif } = await fix.service
      .from('notifications')
      .insert({
        user_id: fix.bob.id,
        workspace_id: fix.workspaceWId,
        type: 'task_assigned',
        payload: { task_id: 'fake', task_title: 'fake', actor_id: fix.alice.id },
      })
      .select()
      .single()
    expect(notif).toBeTruthy()

    const { data, error } = await fix.alice.client
      .from('notifications')
      .select('*')
      .eq('id', notif!.id)
    expect(error).toBeNull()
    expect(data).toEqual([])
  })
})

// ============================================================================
// ai_messages
// ============================================================================
describe('RLS: ai_messages', () => {
  it('bob (invited to W) CAN read shared ai_messages in W', async () => {
    const { data: msg } = await fix.service
      .from('ai_messages')
      .insert({
        workspace_id: fix.workspaceWId,
        scope: 'shared',
        role: 'user',
        author_id: fix.alice.id,
        content: 'hello shared',
      })
      .select()
      .single()
    expect(msg).toBeTruthy()

    const { data, error } = await fix.bob.client.from('ai_messages').select('*').eq('id', msg!.id)
    expect(error).toBeNull()
    expect(data).toHaveLength(1)
  })

  it("bob can't read alice's PRIVATE ai_messages in W (private = owner only)", async () => {
    const { data: msg } = await fix.service
      .from('ai_messages')
      .insert({
        workspace_id: fix.workspaceWId,
        scope: 'private',
        role: 'user',
        author_id: fix.alice.id,
        content: 'private to alice',
      })
      .select()
      .single()
    expect(msg).toBeTruthy()

    const { data, error } = await fix.bob.client.from('ai_messages').select('*').eq('id', msg!.id)
    expect(error).toBeNull()
    expect(data).toEqual([])
  })
})

// ============================================================================
// preview_pins
// ============================================================================
describe('RLS: preview_pins', () => {
  it("alice can't delete a pin in bob's workspace V (not owner)", async () => {
    const { data: pin } = await fix.service
      .from('preview_pins')
      .insert({
        workspace_id: fix.workspaceVId,
        url: 'https://example.com',
        x_pct: 50,
        y_pct: 50,
        created_by: fix.bob.id,
      })
      .select()
      .single()
    expect(pin).toBeTruthy()

    const { data, error } = await fix.alice.client
      .from('preview_pins')
      .delete()
      .eq('id', pin!.id)
      .select()
    expect(error !== null || (data?.length ?? 0) === 0).toBe(true)
  })
})

// ============================================================================
// workspace_snapshots
// ============================================================================
describe('RLS: workspace_snapshots', () => {
  it("alice can't read snapshots in bob's workspace V", async () => {
    const { data: snap } = await fix.service
      .from('workspace_snapshots')
      .insert({
        workspace_id: fix.workspaceVId,
        url: 'https://example.com',
        storage_path: `${fix.workspaceVId}/snap.png`,
        status: 'ready',
      })
      .select()
      .single()
    expect(snap).toBeTruthy()

    const { data, error } = await fix.alice.client
      .from('workspace_snapshots')
      .select('*')
      .eq('id', snap!.id)
    expect(error).toBeNull()
    expect(data).toEqual([])
  })
})

// ============================================================================
// invitations (sanity — owner-only writes)
// ============================================================================
describe('RLS: invitations', () => {
  it("bob (invited to W, but not owner) can't create an invitation in W", async () => {
    const { data, error } = await fix.bob.client
      .from('invitations')
      .insert({
        workspace_id: fix.workspaceWId,
        email: 'eve@example.com',
        token: `forge-${Math.random().toString(36).slice(2)}`,
      })
      .select()
    expect(error !== null || (data?.length ?? 0) === 0).toBe(true)
  })
})
