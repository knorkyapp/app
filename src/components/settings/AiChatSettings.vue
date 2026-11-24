<script setup lang="ts">
import { computed } from 'vue'
import { aiFetch } from '@/ai/aiFetch'
import { aiKeyVault } from '@/ai/aiKeys'
import { useAiChatSettings } from '@/ai/aiChatSettings'
import { checkAiKey } from '@/ai/checkKey'
import { AI_PROVIDER_IDS, AI_PROVIDERS } from '@/ai/providers'
import { useAiChatAvailability } from '@/composables/useAiChatAvailability'
import { isTauri } from '@/storage'
import ProviderToken from './ProviderToken.vue'
import SettingRow from './SettingRow.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

// Settings → AI assistants → AI chat: the switch, which service answers, its
// model, and the user's own key for it: in the keychain on the desktop, in the
// page's memory only on the web (src/ai/aiKeys.ts).
// Off until turned on; on an account without the feature the switch is shown
// but cannot be turned on, with the reason beside it.
const chat = useAiChatSettings()
const availability = useAiChatAvailability()
const providers = AI_PROVIDER_IDS.map((id) => AI_PROVIDERS[id])
const current = computed(() => AI_PROVIDERS[chat.provider])
const keyDesc = isTauri() ? 'aiChat.settings.keyDesc' : 'aiChat.settings.keyDescWeb'
const verify = (key: string) => checkAiKey(chat.provider, aiFetch(chat.provider, key))

function onModel(event: Event): void {
  chat.setModel(chat.provider, (event.target as HTMLInputElement).value)
}
</script>

<template>
  <div class="ai-chat-settings stack" data-test="ai-chat-settings">
    <h3>{{ $t('aiChat.title') }}</h3>
    <SettingRow
      id="ai-chat-enabled"
      label-key="aiChat.settings.enabled"
      desc-key="aiChat.settings.enabledDesc"
    >
      <BaseSwitch
        v-model="chat.enabled"
        name="ai-chat-enabled"
        data-test="ai-chat-enabled"
        :disabled="!availability.pro.value && !chat.enabled"
      />
    </SettingRow>
    <p v-if="!availability.pro.value" class="muted" data-test="ai-chat-needs-pro">
      {{ $t('aiChat.gate.notPro') }}
    </p>

    <template v-if="chat.enabled">
      <SettingRow id="ai-chat-provider" label-key="aiChat.settings.provider">
        <select v-model="chat.provider" name="ai-chat-provider" data-test="ai-chat-provider">
          <option v-for="p in providers" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </SettingRow>
      <SettingRow
        id="ai-chat-model"
        label-key="aiChat.settings.model"
        desc-key="aiChat.settings.modelDesc"
      >
        <input
          :value="chat.modelFor(chat.provider)"
          name="ai-chat-model"
          autocomplete="off"
          spellcheck="false"
          data-test="ai-chat-model"
          @change="onModel"
        />
      </SettingRow>
      <ProviderToken
        :key="current.id"
        :account="current.keyAccount"
        :desc-key="keyDesc"
        :token-url="current.keyUrl"
        :verify="verify"
        :vault="aiKeyVault(current.id, verify)"
      />
    </template>
  </div>
</template>

<style scoped>
.ai-chat-settings h3 {
  margin: 0;
}
.ai-chat-settings > p {
  margin: 0;
}
</style>
