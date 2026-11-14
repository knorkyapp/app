<script setup lang="ts">
import { onMounted } from 'vue'
import { useAiAssistantConnect } from '@/composables/useAiAssistantConnect'
import { useCopyFeedback } from '@/composables/useCopyFeedback'

// Settings → AI & API while signed in: what to paste into an AI assistant's
// connector dialog. Shows nothing unless the server offers MCP and the build
// knows the client ID. The ID for signing in without a browser shows only
// when the build knows that one too.
const { address, clientId, deviceClientId, visible, load } = useAiAssistantConnect()
const addressCopy = useCopyFeedback()
const clientIdCopy = useCopyFeedback()
const deviceIdCopy = useCopyFeedback()

onMounted(load)
</script>

<template>
  <div v-if="visible && address" class="ai-assistant" data-test="ai-assistant">
    <h3>{{ $t('settings.aiAssistant') }}</h3>
    <p class="muted hint">{{ $t('settings.aiAssistantIntro') }}</p>
    <dl>
      <dt>{{ $t('settings.aiAssistantAddress') }}</dt>
      <dd>
        <code>{{ address }}</code>
        <button type="button" data-test="ai-copy-address" @click="addressCopy.copy(address)">
          {{
            addressCopy.copied.value
              ? $t('settings.aiAssistantCopied')
              : $t('settings.aiAssistantCopy')
          }}
        </button>
      </dd>
      <dt>{{ $t('settings.aiAssistantClientId') }}</dt>
      <dd>
        <code>{{ clientId }}</code>
        <button type="button" data-test="ai-copy-client-id" @click="clientIdCopy.copy(clientId)">
          {{
            clientIdCopy.copied.value
              ? $t('settings.aiAssistantCopied')
              : $t('settings.aiAssistantCopy')
          }}
        </button>
      </dd>
    </dl>
    <p class="muted hint">{{ $t('settings.aiAssistantHowTo') }}</p>
    <dl v-if="deviceClientId" data-test="ai-device">
      <dt>{{ $t('settings.aiAssistantDeviceClientId') }}</dt>
      <dd>
        <code>{{ deviceClientId }}</code>
        <button
          type="button"
          data-test="ai-copy-device-client-id"
          @click="deviceIdCopy.copy(deviceClientId)"
        >
          {{
            deviceIdCopy.copied.value
              ? $t('settings.aiAssistantCopied')
              : $t('settings.aiAssistantCopy')
          }}
        </button>
      </dd>
    </dl>
    <p v-if="deviceClientId" class="muted hint">{{ $t('settings.aiAssistantDeviceHowTo') }}</p>
  </div>
</template>

<style scoped>
.ai-assistant {
  max-width: 620px;
  margin-top: var(--space-3);
}
h3 {
  margin: 0 0 var(--space-1);
  font-size: 1rem;
}
.hint {
  margin: 0;
  font-size: 0.85rem;
}
dl {
  margin: var(--space-2) 0;
}
dt {
  font-weight: 500;
  margin-top: var(--space-2);
}
dd {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-1) 0 0;
}
code {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
  user-select: all;
}
button {
  flex: none;
}
</style>
