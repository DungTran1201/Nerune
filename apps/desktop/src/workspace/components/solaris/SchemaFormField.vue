<script setup lang="ts">
import { ref } from "vue";
import type {
  SolarisDirectoryGrantDTO,
  SolarisSchemaField,
} from "@vrm/platform-contracts";
import AppIcon from "../../../components/AppIcon.vue";

const props = defineProps<{
  field: SolarisSchemaField;
  modelValue: unknown;
  grants: readonly SolarisDirectoryGrantDTO[];
  idPrefix: string;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", val: unknown): void;
  (e: "pick-directory"): void;
  (e: "pick-file"): void;
}>();

const newTagInput = ref("");

function addTagItem() {
  const cleaned = newTagInput.value.trim().replace(/^\./, "");
  if (!cleaned) return;
  const current = Array.isArray(props.modelValue)
    ? props.modelValue.map((x) => String(x))
    : [];
  if (!current.includes(cleaned)) {
    emit("update:modelValue", [...current, cleaned]);
  }
  newTagInput.value = "";
}

function removeTagItem(item: string) {
  const current = Array.isArray(props.modelValue)
    ? props.modelValue.map((x) => String(x))
    : [];
  emit(
    "update:modelValue",
    current.filter((x) => x !== item),
  );
}

function updateObjectProp(propKey: string, val: unknown) {
  const current =
    props.modelValue &&
    typeof props.modelValue === "object" &&
    !Array.isArray(props.modelValue)
      ? { ...(props.modelValue as Record<string, unknown>) }
      : {};
  current[propKey] = val;
  emit("update:modelValue", current);
}
</script>

<template>
  <div class="schema-field">
    <div class="field-header">
      <label class="field-label" :for="idPrefix + '-' + field.key">
        <span>{{ field.label }}</span>
        <span v-if="field.required" class="req-mark" aria-label="Required"
          >*</span
        >
      </label>
      <span v-if="field.uiHint?.unit" class="unit-badge">{{
        field.uiHint.unit
      }}</span>
    </div>

    <!-- Directory / File Grant Picker -->
    <div
      v-if="field.type === 'directory_path' || field.type === 'file_path'"
      class="grant-picker-row"
    >
      <select
        :id="idPrefix + '-' + field.key"
        class="field-control"
        :value="typeof modelValue === 'string' ? modelValue : ''"
        @change="
          emit('update:modelValue', ($event.target as HTMLSelectElement).value)
        "
      >
        <option value="">
          {{
            grants.length === 0
              ? "No authorized folder or file yet"
              : "Select an authorized grant..."
          }}
        </option>
        <option v-for="g in grants" :key="g.grantId" :value="g.grantId">
          [{{ g.kind === "file" ? "File" : "Folder" }}] {{ g.label }}
        </option>
      </select>

      <div class="grant-btn-row">
        <button
          :id="idPrefix + '-' + field.key + '-pick-dir'"
          type="button"
          class="grant-action-btn"
          @click="emit('pick-directory')"
        >
          <AppIcon name="folder" size="13" />
          <span>Authorize Folder</span>
        </button>
        <button
          v-if="field.type === 'file_path'"
          :id="idPrefix + '-' + field.key + '-pick-file'"
          type="button"
          class="grant-action-btn"
          @click="emit('pick-file')"
        >
          <AppIcon name="file-text" size="13" />
          <span>Authorize File</span>
        </button>
      </div>
    </div>

    <!-- Enum Select -->
    <select
      v-else-if="field.type === 'enum'"
      :id="idPrefix + '-' + field.key"
      class="field-control"
      :value="typeof modelValue === 'string' ? modelValue : ''"
      @change="
        emit('update:modelValue', ($event.target as HTMLSelectElement).value)
      "
    >
      <option
        v-for="opt in field.enumOptions || []"
        :key="opt.value"
        :value="opt.value"
      >
        {{ opt.label }}
      </option>
    </select>

    <!-- Number Input -->
    <input
      v-else-if="field.type === 'number'"
      :id="idPrefix + '-' + field.key"
      type="number"
      class="field-control"
      :min="field.min"
      :max="field.max"
      :step="field.step ?? 1"
      :value="typeof modelValue === 'number' ? modelValue : ''"
      @input="
        emit(
          'update:modelValue',
          Number(($event.target as HTMLInputElement).value),
        )
      "
    />

    <!-- Boolean Switch -->
    <label
      v-else-if="field.type === 'boolean'"
      class="switch-row"
      :for="idPrefix + '-' + field.key"
    >
      <input
        :id="idPrefix + '-' + field.key"
        type="checkbox"
        :checked="Boolean(modelValue)"
        @change="
          emit('update:modelValue', ($event.target as HTMLInputElement).checked)
        "
      />
      <span class="switch-caption">{{
        Boolean(modelValue) ? "Enabled" : "Disabled"
      }}</span>
    </label>

    <!-- Array Tag List -->
    <div v-else-if="field.type === 'array'" class="tag-list-box">
      <div
        class="tag-chips"
        v-if="Array.isArray(modelValue) && modelValue.length"
      >
        <span v-for="item in modelValue" :key="String(item)" class="tag-chip">
          <span>{{ item }}</span>
          <button
            type="button"
            class="tag-remove-btn"
            :aria-label="'Remove ' + String(item)"
            @click="removeTagItem(String(item))"
          >
            ×
          </button>
        </span>
      </div>
      <div class="tag-add-row">
        <input
          :id="idPrefix + '-' + field.key"
          v-model="newTagInput"
          type="text"
          class="field-control"
          :placeholder="`Add ${field.itemLabel || 'item'}...`"
          @keydown.enter.prevent="addTagItem"
        />
        <button type="button" class="grant-action-btn" @click="addTagItem">
          Add
        </button>
      </div>
    </div>

    <!-- Nested Object Group -->
    <div
      v-else-if="field.type === 'object' && field.properties?.length"
      class="nested-group"
    >
      <SchemaFormField
        v-for="sub in field.properties"
        :key="sub.key"
        :field="sub"
        :grants="grants"
        :id-prefix="idPrefix + '-' + field.key"
        :model-value="
          modelValue && typeof modelValue === 'object'
            ? (modelValue as Record<string, unknown>)[sub.key]
            : undefined
        "
        @update:model-value="updateObjectProp(sub.key, $event)"
        @pick-directory="emit('pick-directory')"
        @pick-file="emit('pick-file')"
      />
    </div>

    <!-- Default String Input -->
    <input
      v-else
      :id="idPrefix + '-' + field.key"
      type="text"
      class="field-control"
      :placeholder="field.placeholder || ''"
      :value="typeof modelValue === 'string' ? modelValue : ''"
      @input="
        emit('update:modelValue', ($event.target as HTMLInputElement).value)
      "
    />

    <p class="field-desc">
      {{ field.uiHint?.helperText || field.description }}
    </p>
  </div>
</template>

<style scoped>
.schema-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.field-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.field-label {
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--text-primary);
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.req-mark {
  color: var(--accent-danger);
}

.unit-badge {
  font-size: 0.68rem;
  font-family: var(--font-family-mono);
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--accent-muted);
  color: var(--text-muted);
}

.field-control {
  width: 100%;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--btn-surface-border);
  background: var(--glass-input);
  color: var(--text-primary);
  font-size: 0.81rem;
  font-family: inherit;
}

.field-control:focus {
  background: var(--glass-input-focus);
  border-color: var(--accent-cyan);
  outline: none;
}

.grant-picker-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.grant-btn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.grant-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  font-size: 0.75rem;
  font-weight: 600;
}

.grant-action-btn:hover {
  background: var(--btn-surface-hover-bg);
  border-color: var(--accent-cyan);
}

.switch-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  padding: 4px 0;
}

.switch-caption {
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.tag-list-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tag-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  max-height: 92px;
  overflow-y: auto;
}

.tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--btn-info-bg);
  border: 1px solid var(--btn-info-border);
  color: var(--btn-info-fg);
  font-size: 0.72rem;
  font-family: var(--font-family-mono);
}

.tag-remove-btn {
  color: inherit;
  font-size: 0.82rem;
  line-height: 1;
  padding: 0 2px;
}

.tag-add-row {
  display: flex;
  gap: 6px;
}

.nested-group {
  padding: 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--liquid-glass-border);
  background: var(--bg-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.field-desc {
  font-size: 0.72rem;
  color: var(--text-muted);
  line-height: 1.35;
}
</style>
