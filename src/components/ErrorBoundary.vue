<script setup lang="ts">
/**
 * Top-level error boundary.
 *
 * Vue 3's onErrorCaptured catches render / lifecycle errors from
 * descendant components. Without this, any uncaught error blanks
 * the whole app — a render bug in (say) PreviewSection takes down
 * the rail, the sidebar, and the auth shell along with it.
 *
 * On error: capture the error, log it, and show a fallback UI with
 * enough info for the user to copy and share. The "Try again"
 * button resets the boundary so the next render attempt re-mounts
 * the app shell. A hard reload is offered as the nuclear option.
 *
 * Returning `false` from onErrorCaptured stops propagation so the
 * error doesn't keep bubbling up to nothing. We still re-throw to
 * the console via console.error for the dev tools breadcrumb.
 */
import { onErrorCaptured, ref } from 'vue'

const error = ref<Error | null>(null)
const componentName = ref<string | null>(null)

onErrorCaptured((err, instance, info) => {
  error.value = err instanceof Error ? err : new Error(String(err))
  // info is a string like "render function" / "setup function" /
  // "scheduler flush". instance.$options.name (if any) helps point
  // at where the error came from.
  componentName.value =
    (instance as unknown as { $options?: { name?: string; __name?: string } } | null)?.$options
      ?.name ??
    (instance as unknown as { $options?: { __name?: string } } | null)?.$options?.__name ??
    null
  console.error('[ErrorBoundary]', info, err)
  // Returning false stops propagation. Without it, Vue continues
  // bubbling and may double-fire other handlers.
  return false
})

function reset() {
  error.value = null
  componentName.value = null
}

function reload() {
  window.location.reload()
}

function copyDebugInfo() {
  const text = [
    `Error: ${error.value?.message ?? 'unknown'}`,
    `Component: ${componentName.value ?? 'unknown'}`,
    `URL: ${window.location.href}`,
    `User-Agent: ${navigator.userAgent}`,
    '',
    'Stack:',
    error.value?.stack ?? '(none)',
  ].join('\n')
  void navigator.clipboard.writeText(text).catch(() => {
    // Ignore — clipboard API can be unavailable on http://; the
    // error block is selectable as a fallback.
  })
}
</script>

<template>
  <slot v-if="!error" />
  <div
    v-else
    class="flex min-h-screen items-center justify-center bg-[color:var(--color-surface-2)] px-6 py-10"
    role="alert"
  >
    <div
      class="w-full max-w-lg rounded-xl bg-[color:var(--color-surface)] p-8 shadow-sm ring-1 ring-[color:var(--color-rule)]"
    >
      <p class="text-sm font-semibold uppercase tracking-wider text-red-600">Something broke</p>
      <h1 class="mt-2 text-xl font-bold text-ink">The app hit an unexpected error</h1>
      <p class="mt-2 text-md text-muted">
        This is almost certainly a bug. The error is logged in your browser's console.
        <span v-if="componentName">
          The fault was in <code class="font-mono text-[12px]">{{ componentName }}</code
          >.
        </span>
      </p>

      <pre
        class="mt-4 max-h-40 overflow-auto rounded-md bg-[color:var(--color-surface-2)] p-3 text-[11px] leading-snug text-[color:var(--color-ink)] ring-1 ring-[color:var(--color-rule)]"
        >{{ error?.message }}</pre
      >

      <div class="mt-5 flex flex-wrap gap-2">
        <button type="button" class="btn-primary px-4 py-2 text-md" @click="reset">
          Try again
        </button>
        <button
          type="button"
          class="rounded-md border border-[color:var(--color-rule)] px-4 py-2 text-md text-muted transition hover:bg-[color:var(--color-surface-2)]"
          @click="reload"
        >
          Reload page
        </button>
        <button
          type="button"
          class="rounded-md border border-[color:var(--color-rule)] px-4 py-2 text-md text-muted transition hover:bg-[color:var(--color-surface-2)]"
          @click="copyDebugInfo"
        >
          Copy debug info
        </button>
      </div>
    </div>
  </div>
</template>
