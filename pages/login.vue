<template>
  <main class="flex min-h-dvh items-center justify-center bg-paper px-5 py-8">
    <div v-if="!handingOver" class="juice-card w-full max-w-sm p-7 shadow-2xl">
      <div class="flex items-center gap-2.5 text-base font-semibold tracking-tight text-ink">
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#f3f3f3" d="M12 2a10 10 0 1 0 9.16 14L13.5 12l7.66-4A10 10 0 0 0 12 2Z" />
        </svg>
        <span>The Reader</span>
      </div>
      <h1 class="mt-4 font-reading text-2xl font-medium tracking-tight text-ink">
        {{ isSignUp ? 'Create account' : 'Sign in' }}
      </h1>
      <HairlineRule class="mt-4 mb-6" />

      <form class="space-y-4" @submit.prevent="handleSubmit">
        <div v-if="isSignUp">
          <label for="name" class="mb-1.5 block"><MonoLabel>Name</MonoLabel></label>
          <input id="name" v-model="name" type="text" autocomplete="name" class="juice-input">
        </div>
        <div>
          <label for="email" class="mb-1.5 block"><MonoLabel>Email</MonoLabel></label>
          <input id="email" v-model="email" type="email" required autocomplete="email" class="juice-input">
        </div>
        <div>
          <label for="password" class="mb-1.5 block"><MonoLabel>Password</MonoLabel></label>
          <input
            id="password"
            v-model="password"
            type="password"
            required
            :minlength="isSignUp ? 12 : undefined"
            :autocomplete="isSignUp ? 'new-password' : 'current-password'"
            class="juice-input"
          >
          <p v-if="isSignUp" class="mt-1.5 text-xs text-mute">
            At least 12 characters, with a letter and a digit.
          </p>
        </div>
        <div v-if="isSignUp">
          <label for="invite" class="mb-1.5 block"><MonoLabel>Invite code</MonoLabel></label>
          <input id="invite" v-model="inviteCode" type="text" required autocomplete="off" class="juice-input">
        </div>

        <p v-if="error" class="text-sm text-[#f07575]">{{ error }}</p>

        <div class="flex items-center justify-between pt-3">
          <ActionLabel accent :disabled="loading" @click="handleSubmit">
            {{ loading ? 'Working…' : isSignUp ? 'Sign up' : 'Sign in' }}
          </ActionLabel>
          <button
            type="button"
            class="mono-button"
            @click="isSignUp = !isSignUp; error = null"
          >
            {{ isSignUp ? 'Have an account?' : 'New here?' }}
          </button>
        </div>
      </form>
    </div>
  </main>
</template>

<script setup lang="ts">
import { authLoginUrl, handsOverLogin, safeRedirectTarget } from '~/utils/authLogin'

const { loggedIn, signIn, signUp } = useAuth()
const route = useRoute()
const loading = ref(false)
const error = ref<string | null>(null)
const isSignUp = ref(false)
const email = ref('')
const password = ref('')
const name = ref('')
const inviteCode = ref('')

function goToTarget() {
  const target = safeRedirectTarget(route.query.redirect)
  return navigateTo(target, { external: target.startsWith('https://') })
}

const handingOver = ref(false)
onMounted(() => {
  if (route.query.direct || !handsOverLogin(window.location.hostname)) return
  if (window.matchMedia('(display-mode: standalone)').matches) return
  handingOver.value = true
  window.location.replace(authLoginUrl(route.query.redirect, window.location.origin))
})

watch(loggedIn, (isLoggedIn) => {
  if (isLoggedIn) {
    goToTarget()
  }
}, { immediate: true })

const handleSubmit = async () => {
  if (loading.value) return
  loading.value = true
  error.value = null

  try {
    if (isSignUp.value) {
      await signUp(email.value, password.value, name.value || undefined, inviteCode.value)
    } else {
      await signIn(email.value, password.value)
    }
    await goToTarget()
  } catch (err: any) {
    error.value = err.data?.statusMessage || err.message || 'Authentication failed'
  } finally {
    loading.value = false
  }
}
</script>
