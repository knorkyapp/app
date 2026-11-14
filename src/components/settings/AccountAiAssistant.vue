<script setup lang="ts">
import { onMounted } from 'vue'
import { useAiAssistantConnect } from '@/composables/useAiAssistantConnect'
import AiConnectValue from './AiConnectValue.vue'

// Settings → Account → AI assistants while signed in: what to paste into an
// AI client, grouped by the kind of client, so each group holds everything
// that client needs. Claude signs in in a browser; your own bot without a
// browser signs in with a code, through a client ID of its own, shown only
// when the build knows one. When the server offers no MCP, says so.
const { address, clientId, deviceClientId, visible, loaded, load } = useAiAssistantConnect()

onMounted(load)
</script>

<template>
  <div v-if="visible && address" class="ai-assistant" data-test="ai-assistant">
    <section data-test="ai-claude">
      <h3>{{ $t('settings.aiAssistantClaude') }}</h3>
      <p class="muted hint">{{ $t('settings.aiAssistantIntro') }}</p>
      <dl>
        <AiConnectValue
          :label="$t('settings.aiAssistantAddress')"
          :value="address"
          copy-test="ai-copy-address"
        />
        <AiConnectValue
          :label="$t('settings.aiAssistantClientId')"
          :value="clientId"
          copy-test="ai-copy-client-id"
        />
      </dl>
      <p class="muted hint">{{ $t('settings.aiAssistantHowTo') }}</p>
    </section>
    <section v-if="deviceClientId" data-test="ai-device">
      <h3>{{ $t('settings.aiAssistantDevice') }}</h3>
      <p class="muted hint">{{ $t('settings.aiAssistantDeviceHowTo') }}</p>
      <dl>
        <AiConnectValue
          :label="$t('settings.aiAssistantAddress')"
          :value="address"
          copy-test="ai-copy-device-address"
        />
        <AiConnectValue
          :label="$t('settings.aiAssistantClientId')"
          :value="deviceClientId"
          copy-test="ai-copy-device-client-id"
        />
      </dl>
    </section>
  </div>
  <p v-else-if="loaded" class="muted hint" data-test="ai-unavailable">
    {{ $t('settings.aiAssistantUnavailable') }}
  </p>
</template>

<style scoped>
.ai-assistant {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  max-width: 620px;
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
</style>
