<template>
  <header class="topbar">
    <div class="topbar-left">
      <button class="mobile-menu-btn" type="button" aria-label="Toggle navigation" @click="toggleSidebar">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="4" y1="7" x2="20" y2="7" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="17" x2="20" y2="17" />
        </svg>
      </button>
      <MonoLabel dash class="topbar-title text-ink">Claude Desktop · MCP</MonoLabel>
    </div>
    <div class="topbar-actions">
      <NuxtLink to="/" class="action-btn">Back to Deck</NuxtLink>
    </div>
  </header>

  <main class="room-scroll">
    <div class="room-shell space-y-6">
      <div>
        <h1 class="font-reading text-2xl font-medium tracking-tight text-ink">Claude Desktop Integration</h1>
        <p class="mt-1.5 text-sm text-mute">
          Connect The Librarian to Claude Desktop using the Model Context Protocol (MCP).
        </p>
      </div>

      <!-- Token Status -->
      <section class="juice-card p-5">
        <MonoLabel dash>Token status</MonoLabel>

        <div v-if="config?.hasToken" class="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-[10px] border border-rule-card bg-paper-sunk px-4 py-3.5">
          <div>
            <p class="text-sm font-medium text-ink">Token active</p>
            <p class="mt-0.5 text-xs text-mute">Created {{ formatDate(config.tokenCreatedAt) }}</p>
          </div>
          <button
            type="button"
            class="mono-button mono-button--danger"
            :disabled="loading"
            @click="revokeToken"
          >Revoke</button>
        </div>

        <div v-else class="mt-4 rounded-[10px] border border-rule-card bg-paper-sunk px-4 py-3.5">
          <p class="text-sm font-medium text-ink">No token generated</p>
          <p class="mt-0.5 text-xs text-mute">
            Generate a token to connect Claude Desktop to your Reader account.
          </p>
        </div>

        <div class="mt-4">
          <ActionLabel accent :disabled="loading" @click="generateToken">
            {{ config?.hasToken ? 'Regenerate token' : 'Generate token' }}
          </ActionLabel>
        </div>

        <div v-if="generatedToken" class="mt-5">
          <p class="mb-2 text-xs text-accent-ink">
            Shown once — copy or run one of the setup steps below before leaving this page.
          </p>
          <div class="code-well break-all">{{ generatedToken }}</div>
        </div>
      </section>

      <!-- Configuration -->
      <section v-if="generatedToken || config?.hasToken" class="juice-card p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <MonoLabel dash>Setup instructions</MonoLabel>
          <div class="seg-control two-col w-48">
            <button
              type="button"
              class="seg-btn"
              :class="{ active: setupMethod === 'automatic' }"
              @click="setupMethod = 'automatic'"
            >Automatic</button>
            <button
              type="button"
              class="seg-btn"
              :class="{ active: setupMethod === 'manual' }"
              @click="setupMethod = 'manual'"
            >Manual</button>
          </div>
        </div>

        <!-- Automatic -->
        <div v-if="setupMethod === 'automatic'" class="mt-5 space-y-6">
          <div>
            <h2 class="font-reading text-lg font-medium text-ink">One-line setup</h2>
            <p class="mt-1 mb-3 text-sm text-mute">
              Run this in your terminal from your local clone of the Reader repository:
            </p>
            <div class="relative">
              <div class="code-well overflow-x-auto pr-12"><code>{{ oneLineCommand }}</code></div>
              <button
                type="button"
                class="action-btn icon-only absolute right-2 top-2"
                aria-label="Copy to clipboard"
                title="Copy to clipboard"
                @click="copyToClipboard(oneLineCommand)"
              >
                <svg class="ico" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                </svg>
              </button>
            </div>
          </div>

          <div>
            <h2 class="font-reading text-lg font-medium text-ink">Download the script</h2>
            <p class="mt-1 mb-3 text-sm text-mute">Or download and inspect it before running:</p>
            <a :href="`${config?.appUrl}/api/setup-mcp`" download="setup-mcp.sh" class="btn-subtle">
              Download setup-mcp.sh
            </a>
            <div class="code-well mt-3">
              <div class="text-faint"># After downloading:</div>
              <div>chmod +x setup-mcp.sh</div>
              <div>./setup-mcp.sh --token {{ generatedToken || 'YOUR_TOKEN' }}</div>
            </div>
          </div>
        </div>

        <!-- Manual -->
        <div v-if="setupMethod === 'manual'" class="mt-5 space-y-6">
          <dl class="space-y-2 rounded-[10px] border border-rule-card bg-paper-sunk p-4 text-xs">
            <div class="flex flex-wrap justify-between gap-2">
              <dt class="text-mute">API URL</dt>
              <dd><code class="font-mono text-ink">{{ config?.appUrl }}</code></dd>
            </div>
            <div class="flex flex-wrap justify-between gap-2">
              <dt class="text-mute">Claude config path</dt>
              <dd class="break-all text-right"><code class="font-mono text-ink">{{ localClaudePath }}</code></dd>
            </div>
          </dl>

          <div>
            <h2 class="font-reading text-lg font-medium text-ink">1. Get configuration</h2>
            <div class="mt-3 mb-3 flex flex-wrap gap-2">
              <ActionLabel @click="downloadConfigFile">Download JSON</ActionLabel>
              <ActionLabel @click="copyToClipboard(configJson)">Copy JSON</ActionLabel>
            </div>
            <div class="code-well max-h-96 overflow-auto"><pre>{{ configJson }}</pre></div>
          </div>

          <div>
            <h2 class="font-reading text-lg font-medium text-ink">2. Install and restart Claude Desktop</h2>
            <p class="mt-1 text-sm text-mute">
              Merge <code class="font-mono text-ink">mcpServers</code> into <code class="font-mono text-ink">{{ localClaudePath }}</code>, then restart Claude Desktop.
            </p>
          </div>
        </div>

        <HairlineRule class="my-6" />

        <!-- Connection Test -->
        <div>
          <h2 class="font-reading text-lg font-medium text-ink">Test connection</h2>
          <p class="mt-1 mb-3 text-sm text-mute">Verify that your session and MCP endpoint respond cleanly:</p>
          <ActionLabel :disabled="testingConnection" @click="testConnection">
            {{ testingConnection ? 'Testing…' : 'Test connection' }}
          </ActionLabel>

          <div v-if="connectionTestResult" class="mt-4 rounded-[10px] border border-rule-card bg-paper-sunk px-4 py-3 text-sm">
            <p :class="connectionTestResult.success ? 'text-accent-ink' : 'text-[#f07575]'">
              {{ connectionTestResult.success ? '✓' : '✗' }} {{ connectionTestResult.message }}
            </p>
            <p v-if="connectionTestResult.success" class="mt-1 text-xs text-mute">
              Connected as {{ connectionTestResult.user?.email }}
            </p>
          </div>
        </div>

        <HairlineRule class="my-6" />

        <div>
          <MonoLabel dash>Available MCP tools</MonoLabel>
          <ul class="mt-3 grid gap-1.5 text-xs text-mute sm:grid-cols-2">
            <li><code class="font-mono text-ink">list_feeds</code> — all RSS feeds</li>
            <li><code class="font-mono text-ink">get_recent_articles</code> — recent articles</li>
            <li><code class="font-mono text-ink">get_saved_articles</code> — saved shelf items</li>
            <li><code class="font-mono text-ink">save_article</code> — save for later</li>
            <li><code class="font-mono text-ink">add_article</code> — save manual URL</li>
            <li><code class="font-mono text-ink">tag_article</code> — organize with tags</li>
          </ul>
        </div>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
const { showSuccess, showError } = useToast()
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

const loading = ref(false)
const generatedToken = ref<string | null>(null)
const config = ref<any>(null)
const setupMethod = ref<'automatic' | 'manual'>('automatic')
const testingConnection = ref(false)
const connectionTestResult = ref<any>(null)

const localClaudePath = computed(() => {
  if (import.meta.client) {
    const ua = navigator.userAgent || ''
    if (/Mac/i.test(ua)) return '~/Library/Application Support/Claude/claude_desktop_config.json'
    if (/Win/i.test(ua)) return '%APPDATA%\\Claude\\claude_desktop_config.json'
  }
  return config.value?.claudeConfigPath || '~/.config/Claude/claude_desktop_config.json'
})

onMounted(async () => {
  await loadConfig()
})

const loadConfig = async () => {
  try {
    config.value = await $fetch('/api/user/mcp-config')
  } catch (err) {
    showError('Failed to load MCP configuration')
    console.error(err)
  }
}

const generateToken = async () => {
  loading.value = true
  try {
    const response = await $fetch<{ token: string }>('/api/user/mcp-token', { method: 'POST' })
    generatedToken.value = response.token
    showSuccess('Token generated')
    await loadConfig()
  } catch (err) {
    showError('Failed to generate token')
    console.error(err)
  } finally {
    loading.value = false
  }
}

const revokeToken = async () => {
  if (!confirm('Revoke your MCP token? Claude Desktop will lose access until you generate a new one.')) return
  loading.value = true
  try {
    await $fetch('/api/user/mcp-token', { method: 'DELETE' })
    generatedToken.value = null
    showSuccess('Token revoked')
    await loadConfig()
  } catch (err) {
    showError('Failed to revoke token')
    console.error(err)
  } finally {
    loading.value = false
  }
}

const oneLineCommand = computed(() => {
  const token = generatedToken.value || '<YOUR_MCP_TOKEN>'
  const appUrl = config.value?.appUrl || 'https://reader.phareim.no'
  return `curl -s ${appUrl}/api/install-mcp | bash -s -- --token ${token}`
})

const configJson = computed(() => {
  const repoPath = config.value?.repoPath || '/path/to/reader'
  const token = generatedToken.value || '<YOUR_MCP_TOKEN>'
  const appUrl = config.value?.appUrl || 'https://reader.phareim.no'

  return JSON.stringify({
    mcpServers: {
      'the-librarian': {
        command: 'node',
        args: [
          `${repoPath}/node_modules/.bin/tsx`,
          `${repoPath}/mcp-server/index.ts`,
        ],
        env: {
          READER_API_URL: appUrl,
          MCP_TOKEN: token,
        },
      },
    },
  }, null, 2)
})

const downloadConfigFile = () => {
  const blob = new Blob([configJson.value], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'claude_desktop_config.json'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
  showSuccess('Config downloaded')
}

const testConnection = async () => {
  testingConnection.value = true
  connectionTestResult.value = null
  try {
    connectionTestResult.value = await $fetch('/api/mcp/test')
  } catch {
    connectionTestResult.value = { success: false, message: 'Failed to connect to MCP server' }
  } finally {
    testingConnection.value = false
  }
}

const copyToClipboard = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)
    showSuccess('Copied to clipboard')
  } catch {
    showError('Failed to copy to clipboard')
  }
}

const formatDate = (date: string | undefined) => {
  if (!date) return 'Unknown'
  return new Date(date).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
</script>

<style scoped>
.code-well {
  background: var(--bg-well);
  border: 1px solid var(--rule-card);
  border-radius: 10px;
  padding: 12px 14px;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.65;
  color: var(--ink-primary);
}
.code-well pre {
  margin: 0;
  white-space: pre-wrap;
}
</style>
