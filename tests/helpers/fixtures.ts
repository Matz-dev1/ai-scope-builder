/**
 * RLS test fixtures.
 *
 * Provisions two users + two workspaces + one cross-invite via the
 * service-role client (which bypasses RLS), then returns per-user
 * anon clients with their own JWTs so test assertions exercise the
 * real RLS code path.
 *
 * Naming: every entity gets a `vitest-${nanoid()}` prefix so
 * concurrent runs (or local + CI overlap) don't collide and the
 * `afterAll` cleanup is unambiguous.
 *
 * Cleanup: deleting the auth.users rows cascades through
 * profiles + workspaces + everything FK'd off them. Storage
 * objects under <wsId>/ are NOT cascaded — tests that touch
 * Storage should clean up explicitly.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const URL = process.env.VITE_SUPABASE_URL!
const ANON = process.env.VITE_SUPABASE_ANON_KEY!
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY!
const PASSWORD = process.env.TEST_USER_PASSWORD!

/** Service-role client — bypasses RLS. Use only for setup/teardown. */
export function makeServiceClient(): SupabaseClient {
  return createClient(URL, SERVICE, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

/** Anon client with a fresh storage bucket. Each test user gets
 * their own client so signInWithPassword on one doesn't kick the
 * other out of its session. */
export function makeAnonClient(): SupabaseClient {
  return createClient(URL, ANON, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

/** Cheap unique-ish suffix; full uuid is overkill for an email
 * local-part. */
function rand(len = 8): string {
  return Math.random()
    .toString(36)
    .slice(2, 2 + len)
}

export interface TestUser {
  id: string
  email: string
  client: SupabaseClient
}

/** Create a confirmed auth.users row + sign in to get a per-user
 * client. Email is namespaced so afterAll cleanup is safe even
 * when runs overlap. */
export async function createTestUser(service: SupabaseClient): Promise<TestUser> {
  const email = `vitest+${rand()}@example.com`
  const { data, error } = await service.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  })
  if (error || !data.user) {
    throw new Error(`createTestUser failed: ${error?.message ?? 'no user'}`)
  }
  const client = makeAnonClient()
  const { error: signInErr } = await client.auth.signInWithPassword({ email, password: PASSWORD })
  if (signInErr) throw new Error(`signIn after create failed: ${signInErr.message}`)
  return { id: data.user.id, email, client }
}

export interface TwoUserFixture {
  alice: TestUser // owner of workspace W
  bob: TestUser // owner of workspace V; invited as commenter to Alice's W
  workspaceWId: string // owned by alice; bob has invited access
  workspaceVId: string // owned by bob; alice has NO access
  bobInviteToWId: string // the invitation row alice created for bob
  service: SupabaseClient
}

/**
 * Two users, two workspaces, one cross-invite. The "shared
 * fixture" — provisioned once in beforeAll and reused across
 * every spec file's tests via a module-level cache.
 *
 * Workspace W = alice's workspace, bob is invited (active).
 * Workspace V = bob's workspace, alice is NOT invited.
 */
export async function setupTwoUsersTwoWorkspaces(service: SupabaseClient): Promise<TwoUserFixture> {
  const alice = await createTestUser(service)
  const bob = await createTestUser(service)

  // Workspace W (alice's). Insert via service — RLS would let her
  // self-insert too, but service is faster and immune to env drift.
  const { data: wsW, error: wsWErr } = await service
    .from('workspaces')
    .insert({ name: `vitest-W-${rand()}`, owner_id: alice.id })
    .select()
    .single()
  if (wsWErr || !wsW) throw new Error(`workspace W insert failed: ${wsWErr?.message}`)

  // Workspace V (bob's).
  const { data: wsV, error: wsVErr } = await service
    .from('workspaces')
    .insert({ name: `vitest-V-${rand()}`, owner_id: bob.id })
    .select()
    .single()
  if (wsVErr || !wsV) throw new Error(`workspace V insert failed: ${wsVErr?.message}`)

  // Invitation: alice invites bob to W. Token must be unique.
  const { data: inv, error: invErr } = await service
    .from('invitations')
    .insert({
      workspace_id: wsW.id,
      email: bob.email,
      token: `vitest-${rand(16)}`,
      created_by: alice.id,
    })
    .select()
    .single()
  if (invErr || !inv) throw new Error(`invitation insert failed: ${invErr?.message}`)

  return {
    alice,
    bob,
    workspaceWId: wsW.id,
    workspaceVId: wsV.id,
    bobInviteToWId: inv.id,
    service,
  }
}

/** Delete both test users; cascade handles all child rows. */
export async function teardown(service: SupabaseClient, userIds: string[]): Promise<void> {
  for (const id of userIds) {
    await service.auth.admin.deleteUser(id).catch((e) => {
      console.warn(`[fixtures] deleteUser ${id} failed:`, e?.message ?? e)
    })
  }
}
