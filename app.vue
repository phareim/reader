<template>
  <div class="min-h-dvh bg-paper text-ink font-sans">
    <div v-if="showShell" class="workspace">
      <WorkspaceSidebar />
      <div class="main">
        <NuxtPage />
      </div>
    </div>
    <NuxtPage v-else />
    <BottomBar />
    <AppToast />
    <CommandPalette />
    <ClientOnly>
      <PwaUpdatePrompt />
    </ClientOnly>
  </div>
</template>

<script setup lang="ts">
const route = useRoute()
const { loggedIn, checked } = useAuth()

// Hide the persistent sidebar on /login and on the signed-out doorstep.
const showShell = computed(
  () => route.name !== 'login' && (loggedIn.value || !checked.value),
)
</script>
