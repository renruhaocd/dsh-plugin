/**
 * dsh-variable — Client half.
 *
 * Registers the Settings page 「变量配置」: a list of variables with add, edit,
 * delete, enable and save, plus inline error messages. The Host owns validation
 * and persistence; this module only edits a local draft list and posts it.
 *
 * A secret's value never reaches the browser: the Host sends `value: null` and
 * `masked: true`, the row shows dots, and an untouched row is posted back with
 * `value: null`, which the Host reads as "keep the stored value". A secret the
 * user has just typed is kept in the page's state for the save, but the list
 * still shows dots, so nothing typed is displayed in clear text before or after
 * a save.
 */

window.__ModuleLoader__.load({
  id: 'dsh-variable',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState } = React;

    const NS = 'dsh-variable';
    const API = '/api/dsh-variable/variables';
    const TYPES = ['string', 'number', 'boolean', 'secret'];
    const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
    const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
    const DEFAULT_LIMITS = { maxVariables: 100, nameMaxLength: 64, valueMaxLength: 4000, descriptionMaxLength: 200 };
    const PAGE_SIZE = 10;

    const CSS = `
.dshv-root { display: flex; flex-direction: column; gap: 10px; color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 1.5; max-height: calc(100vh - 240px); }
.dshv-root > :not(.dshv-list-scroll):not(.dshv-mask) { flex: none; }
.dshv-list-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding-right: 4px; }
.dshv-title { margin: 0; font-size: 16px; font-weight: 600; }
.dshv-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dshv-banner { border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md, 8px); padding: 8px 12px; background: var(--dsw-alias-bg-layer-1); font-size: 13px; }
.dshv-banner[data-kind="error"] { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
.dshv-banner[data-kind="ok"] { border-color: var(--dsw-alias-state-success-primary); color: var(--dsw-alias-state-success-primary); }
.dshv-banner[data-kind="warn"] { border-color: var(--dsw-alias-state-warn-primary); }
.dshv-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dshv-search-bar { display: flex; align-items: center; gap: 8px; }
.dshv-search { width: min(320px, 100%); }
.dshv-pager { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.dshv-page-info { font-size: 13px; color: var(--dsw-alias-label-secondary); }
.dshv-dirty { font-size: 12px; color: var(--dsw-alias-state-warn-primary); }
.dshv-count { font-size: 12px; color: var(--dsw-alias-label-secondary); margin-left: auto; }
.dshv-btn { height: 32px; padding: 0 12px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); border-radius: var(--dsw-radius-md, 6px); font-size: 14px; font-family: inherit; cursor: pointer; }
.dshv-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.dshv-btn[data-variant="primary"] { background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary)); border-color: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base)); }
/* Inverse the fill and text on hover so the label stays legible on both save buttons. */
.dshv-btn[data-variant="primary"]:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-1); border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.dshv-btn[data-variant="danger"] { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
.dshv-btn:disabled { opacity: 0.4; cursor: default; }
.dshv-btn:focus-visible, .dshv-switch:focus-visible, .dshv-input:focus-visible, .dshv-select:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
.dshv-btn-compact { padding: 0 10px; }
.dshv-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
/* One variable is exactly two rows: name, value and actions; then the description. */
.dshv-row { border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md, 8px); padding: 8px 12px; background: var(--dsw-alias-bg-layer-1); display: grid; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "name name actions" "desc desc desc" "error error error"; column-gap: 12px; row-gap: 2px; align-items: center; }
.dshv-row[data-enabled="false"] .dshv-name { opacity: 0.6; }
.dshv-cell { display: flex; align-items: center; gap: 6px; min-width: 0; }
.dshv-row > .dshv-cell-name { grid-area: name; }
.dshv-row > .dshv-cell-actions { grid-area: actions; justify-content: flex-end; gap: 8px; }
.dshv-row > .dshv-cell-desc { grid-area: desc; }
.dshv-row-error { grid-area: error; }
.dshv-name { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dshv-type { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; padding: 0 8px; white-space: nowrap; flex: none; }
.dshv-desc { flex: 1 1 auto; min-width: 0; font-size: 12px; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dshv-desc-empty { opacity: 0.5; }
.dshv-error { font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.dshv-switch { width: 36px; height: 20px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-l2)); background: var(--dsw-alias-state-idle-primary); position: relative; cursor: pointer; padding: 0; flex: none; }
.dshv-switch[aria-checked="true"] { background: var(--dsw-alias-state-success-primary); border-color: var(--dsw-alias-state-success-primary); }
.dshv-switch-thumb { position: absolute; top: 1px; left: 1px; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-switch-thumb, var(--dsw-alias-bg-base)); transition: transform 120ms ease; }
.dshv-switch[aria-checked="true"] .dshv-switch-thumb { transform: translateX(16px); }
.dshv-switch:disabled { opacity: 0.4; cursor: default; }
.dshv-mask { position: fixed; inset: 0; z-index: 1000; background: rgba(0, 0, 0, 0.45); display: flex; align-items: center; justify-content: center; padding: 16px; }
.dshv-dialog { width: min(560px, 100%); max-height: 90vh; overflow: auto; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); padding: 16px; background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary); display: flex; flex-direction: column; gap: 12px; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25); }
.dshv-dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dshv-dialog-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.dshv-dialog-close { width: 28px; height: 28px; flex: none; padding: 0; }
/* The dialog is four rows: a tight label column and a full-width content column. */
.dshv-form-grid { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: 8px; row-gap: 8px; align-items: center; }
.dshv-form-label { grid-column: 1; font-size: 13px; color: var(--dsw-alias-label-secondary); white-space: nowrap; text-align: right; }
.dshv-form-row { grid-column: 2; display: flex; align-items: center; gap: 8px; min-width: 0; }
.dshv-form-row > .dshv-input, .dshv-form-row > .dshv-cell { flex: 1 1 auto; min-width: 0; }
.dshv-form-row > .dshv-form-type { width: 96px; flex: none; }
.dshv-form-row > .dshv-form-name { flex: 1 1 auto; }
.dshv-form-row > .dshv-btn[data-variant="primary"] { width: 96px; flex: none; min-width: 0; padding: 0 8px; }
.dshv-form-row > .dshv-form-reveal { width: 96px; flex: none; padding: 0 8px; }
.dshv-form-row[data-testid="row-actions"] { justify-content: flex-end; }
.dshv-form-errors { display: flex; flex-direction: column; gap: 2px; }
.dshv-readonly { flex: 1 1 auto; min-width: 0; height: 32px; line-height: 30px; box-sizing: border-box; padding: 0 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md, 6px); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dshv-input, .dshv-select { height: 32px; width: 100%; min-width: 0; box-sizing: border-box; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 6px); padding: 0 8px; font-size: 14px; font-family: inherit; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); }
.dshv-input { flex: 1 1 auto; }
.dshv-change-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--dsw-alias-label-primary); }
.dshv-change-more { font-size: 13px; color: var(--dsw-alias-label-secondary); }
.dshv-empty { color: var(--dsw-alias-label-secondary); font-size: 13px; border: 1px dashed var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md, 8px); padding: 16px; text-align: center; }
.dshv-issues { margin: 4px 0 0; padding-left: 18px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
`;

    const DICTIONARIES = {
      zh: {
        nav: '变量配置',
        title: '变量配置',
        hint: '每次请求前读取已启用变量并写入系统提示；保存后立即生效，无需重启。',
        modeNote: '极简模式和对话模式不注入变量；敏感值仅在编辑弹窗中按需读取，初始以圆点显示。',
        loading: '正在加载变量…',
        loadFailed: '加载变量失败（{status}），请确认插件已启用后重试。',
        empty: '还没有变量。点击「新增变量」添加第一条。',
        add: '新增变量',
        searchPlaceholder: '搜索变量名或描述',
        searchLabel: '搜索变量名或描述',
        searchClear: '清空搜索',
        searchEmpty: '没有匹配的变量。',
        pageInfo: '第 {page} / {pages} 页（共 {count} 条）',
        prevPage: '上一页',
        nextPage: '下一页',
        closeDialog: '关闭',
        createTitle: '新增变量',
        save: '保存',
        saving: '保存中…',
        discard: '放弃修改',
        confirmDiscard: '确认放弃',
        discardTitle: '放弃修改',
        discardQuestion: '确定放弃以下修改吗？放弃后将恢复为已保存的配置。',
        discardMore: '… 还有 {count} 项修改',
        changeAdded: '新增「{name}」（{type}）',
        changeRemoved: '删除「{name}」',
        changeModified: '修改「{name}」：{fields}',
        changeValue: '值',
        changeDescription: '说明',
        changeEnabled: '启用状态',
        changeType: '类型',
        fieldJoin: '、',
        retry: '重试',
        unsaved: '有未保存的修改',
        saveBlocked: '请先完成或取消上面的表单，再保存。',
        saved: '已保存，后续请求将使用新的变量配置。',
        saveFailed: '保存失败（{status}）。',
        saveUnconfirmed: '保存结果未确认，已重新读取当前配置；你的修改仍保留在列表中，请核对后再试。',
        edit: '编辑',
        remove: '删除',
        confirmRemove: '确认删除',
        removeTitle: '删除变量',
        removeQuestion: '确定删除变量「{name}」吗？保存后才会生效。',
        removeCancel: '取消',
        cancel: '取消',
        formHint: '确认后还需点击「保存」才生效。',
        addTitle: '新增变量',
        editTitle: '编辑变量',
        enabled: '启用',
        enabledFor: '启用 {name}',
        editFor: '编辑 {name}',
        removeFor: '删除 {name}',
        nameLabel: '名称',
        typeLabel: '类型',
        valueLabel: '值',
        descLabel: '说明（可选）',
        dialogName: '名称：',
        dialogValue: '值：',
        dialogDesc: '说明：',
        namePlaceholder: '例如 project_name',
        valuePlaceholder: '变量值',
        descPlaceholder: '告诉模型这个变量什么时候用',
        secretKeep: '留空表示保留原值',
        secretLoading: '正在读取敏感值…',
        secretLoadFailed: '读取敏感值失败，留空表示保留原值。',
        secretRenamed: '改名后需要重新填写敏感变量的值',
        secretMasked: '•'.repeat(10),
        reveal: '显示',
        hide: '隐藏',
        boolChoose: '请选择',
        count: '{count} / {max} 条',
        'type.string': '字符串',
        'type.number': '数字',
        'type.boolean': '布尔',
        'type.secret': '敏感',
        issuesTitle: '以下变量未能加载，已跳过；保存后这些条目会被移除：',
        loadErrorTitle: '已保存的变量配置无法读取：',
        'err.invalid_entry': '变量条目格式不正确。',
        'err.invalid_name': '变量名称不合法：只能使用字母、数字、下划线、点和连字符，且不能以数字或符号开头。',
        'err.name_too_long': '变量名称最长 {max} 个字符。',
        'err.duplicate_name': '变量名称重复：每个变量名称只能出现一次。',
        'err.invalid_type': '不支持的变量类型。',
        'err.empty_value': '变量值不能为空。',
        'err.invalid_number': '变量值不是有效的数字。',
        'err.invalid_boolean': '布尔变量的值只能是 true 或 false。',
        'err.value_too_long': '变量值最长 {max} 个字符。',
        'err.description_too_long': '变量说明最长 {max} 个字符。',
        'err.too_many_variables': '变量数量超过上限 {max} 条。',
        'err.stored_invalid': '已保存的变量配置不是有效的 JSON 数组，请重新保存。',
        'err.stored_too_long': '已保存的变量配置过长，已忽略。',
        'err.stored_unreadable': '读取变量配置失败。',
      },
      en: {
        nav: 'Variables',
        title: 'Variables',
        hint: 'Enabled variables are read before every model request and added to the system prompt; saving applies immediately with no restart.',
        modeNote: 'Minimal and Chat modes do not inject variables; secret values are fetched only when their edit dialog opens and start masked as dots.',
        loading: 'Loading variables…',
        loadFailed: 'Loading variables failed ({status}); check that the plugin is enabled and try again.',
        empty: 'No variables yet. Click Add variable to create the first one.',
        add: 'Add variable',
        searchPlaceholder: 'Search name or description',
        searchLabel: 'Search variable name or description',
        searchClear: 'Clear search',
        searchEmpty: 'No matching variables.',
        pageInfo: 'Page {page} / {pages} ({count} total)',
        prevPage: 'Previous',
        nextPage: 'Next',
        closeDialog: 'Close',
        createTitle: 'Add variable',
        save: 'Save',
        saving: 'Saving…',
        discard: 'Discard changes',
        confirmDiscard: 'Confirm discard',
        discardTitle: 'Discard changes',
        discardQuestion: 'Discard the following changes? The saved configuration will be restored.',
        discardMore: '… and {count} more changes',
        changeAdded: 'Add "{name}" ({type})',
        changeRemoved: 'Delete "{name}"',
        changeModified: 'Change "{name}": {fields}',
        changeValue: 'value',
        changeDescription: 'description',
        changeEnabled: 'enabled state',
        changeType: 'type',
        fieldJoin: ', ',
        retry: 'Retry',
        unsaved: 'Unsaved changes',
        saveBlocked: 'Finish or cancel the form above before saving.',
        saved: 'Saved. Later requests use the new variable configuration.',
        saveFailed: 'Saving failed ({status}).',
        saveUnconfirmed: 'The save could not be confirmed and the current configuration was re-read; your changes are still in the list, so check them and try again.',
        edit: 'Edit',
        remove: 'Delete',
        confirmRemove: 'Confirm delete',
        removeTitle: 'Delete variable',
        removeQuestion: 'Delete the variable "{name}"? The change is applied when you save.',
        removeCancel: 'Cancel',
        cancel: 'Cancel',
        formHint: 'Click Save to apply the change.',
        addTitle: 'Add variable',
        editTitle: 'Edit variable',
        enabled: 'Enabled',
        enabledFor: 'Enable {name}',
        editFor: 'Edit {name}',
        removeFor: 'Delete {name}',
        nameLabel: 'Name',
        typeLabel: 'Type',
        valueLabel: 'Value',
        descLabel: 'Description (optional)',
        dialogName: '名称：',
        dialogValue: '值：',
        dialogDesc: '说明：',
        namePlaceholder: 'for example project_name',
        valuePlaceholder: 'Variable value',
        descPlaceholder: 'Tell the model when this variable applies',
        secretKeep: 'Leave empty to keep the stored value',
        secretLoading: 'Reading the secret value…',
        secretLoadFailed: 'Reading the secret value failed; leave it empty to keep the stored value.',
        secretRenamed: 'A renamed secret needs its value entered again',
        secretMasked: '•'.repeat(10),
        reveal: 'Show',
        hide: 'Hide',
        boolChoose: 'Choose',
        count: '{count} / {max}',
        'type.string': 'String',
        'type.number': 'Number',
        'type.boolean': 'Boolean',
        'type.secret': 'Secret',
        issuesTitle: 'These variables could not be loaded and were skipped; saving removes them:',
        loadErrorTitle: 'The stored variable configuration could not be read:',
        'err.invalid_entry': 'The variable entry is malformed.',
        'err.invalid_name': 'Invalid variable name: use letters, digits, underscore, dot or hyphen, and do not start with a digit or symbol.',
        'err.name_too_long': 'A variable name may hold at most {max} characters.',
        'err.duplicate_name': 'Duplicate variable name: every name may appear only once.',
        'err.invalid_type': 'Unsupported variable type.',
        'err.empty_value': 'The variable value cannot be empty.',
        'err.invalid_number': 'The variable value is not a valid number.',
        'err.invalid_boolean': 'A boolean variable must be true or false.',
        'err.value_too_long': 'A variable value may hold at most {max} characters.',
        'err.description_too_long': 'A variable description may hold at most {max} characters.',
        'err.too_many_variables': 'The list holds more than the {max} variables allowed.',
        'err.stored_invalid': 'The stored variable configuration is not a valid JSON array; save it again.',
        'err.stored_too_long': 'The stored variable configuration is too long and was ignored.',
        'err.stored_unreadable': 'Reading the variable configuration failed.',
      },
    };

    /** Localize one Host issue by its code, falling back to the Host's own text. */
    function issueText(t, item) {
      const key = `err.${item?.code}`;
      const localized = t(key, {
        max: item?.code === 'name_too_long'
          ? DEFAULT_LIMITS.nameMaxLength
          : item?.code === 'value_too_long'
            ? DEFAULT_LIMITS.valueMaxLength
            : item?.code === 'description_too_long'
              ? DEFAULT_LIMITS.descriptionMaxLength
              : DEFAULT_LIMITS.maxVariables,
      });
      return localized === key ? (item?.message ?? item?.code ?? '') : localized;
    }

    /** The list model: the Host's view plus a `masked` flag for stored secrets. */
    function toList(variables) {
      return (Array.isArray(variables) ? variables : []).map((item) => ({
        name: typeof item?.name === 'string' ? item.name : '',
        type: TYPES.includes(item?.type) ? item.type : 'string',
        value: item?.masked === true ? '' : typeof item?.value === 'string' ? item.value : '',
        description: typeof item?.description === 'string' ? item.description : '',
        enabled: item?.enabled !== false,
        masked: item?.masked === true,
      }));
    }

    /** The wire shape: an untouched secret posts `value: null`, meaning "keep". */
    function toWire(list) {
      return list.map((item) => ({
        name: item.name,
        type: item.type,
        value: item.masked ? null : item.value,
        description: item.description,
        enabled: item.enabled,
      }));
    }

    /** Whether a re-read list equals what was submitted. */
    function sameList(serverList, submitted) {
      if (serverList.length !== submitted.length) return false;
      return serverList.every((item, index) => {
        const other = submitted[index];
        if (item.name !== other.name || item.type !== other.type || item.enabled !== other.enabled) return false;
        if (item.description.trim() !== other.description.trim()) return false;
        return item.masked ? other.value === null : item.value.trim() === other.value.trim();
      });
    }

    /** Case-insensitive fuzzy match on name and description: every token must appear. */
    function matchesSearch(item, query) {
      const tokens = String(query ?? '').trim().toLowerCase().split(/\s+/u).filter(Boolean);
      if (tokens.length === 0) return true;
      const haystack = `${item?.name ?? ''} ${item?.description ?? ''}`.toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    }

    /**
     * Summarize what changed between the saved list and the local list.
     *
     * One entry per variable (added, removed, or the fields that changed). The
     * text never includes a value, so a secret stays masked in the summary.
     */
    function describeChanges(savedList, currentList, t) {
      const changes = [];
      const currentByName = new Map(currentList.map((item) => [item.name, item]));
      const savedNames = new Set(savedList.map((item) => item.name));
      for (const base of savedList) {
        const current = currentByName.get(base.name);
        if (current === undefined) {
          changes.push(t('changeRemoved', { name: base.name }));
          continue;
        }
        const fields = [];
        if (base.type !== current.type) fields.push(t('changeType'));
        // A stored secret is masked in the saved list; any revealed edit that
        // is committed back without changes is stored as still masked.
        const valueChanged = base.masked === true ? current.masked !== true : base.value !== current.value;
        if (valueChanged) fields.push(t('changeValue'));
        if ((base.description ?? '') !== (current.description ?? '')) fields.push(t('changeDescription'));
        if (Boolean(base.enabled) !== Boolean(current.enabled)) fields.push(t('changeEnabled'));
        if (fields.length > 0) {
          changes.push(t('changeModified', { name: base.name, fields: fields.join(t('fieldJoin')) }));
        }
      }
      for (const item of currentList) {
        if (!savedNames.has(item.name)) {
          changes.push(t('changeAdded', { name: item.name, type: t(`type.${item.type}`) }));
        }
      }
      return changes;
    }

    /**
     * Validate one draft row before it joins the list; mirrors the Host's rules.
     *
     * @returns {object} one message per offending field; empty when the row is valid.
     */
    function validateDraft(t, draft, list, limits) {
      const errors = {};
      const name = draft.name.trim();
      if (name === '' || !NAME_PATTERN.test(name)) errors.name = t('err.invalid_name');
      else if (name.length > limits.nameMaxLength) errors.name = t('err.name_too_long', { max: limits.nameMaxLength });
      else if (list.some((item, index) => index !== draft.index && item.name === name)) errors.name = t('err.duplicate_name');

      if (!TYPES.includes(draft.type)) errors.type = t('err.invalid_type');

      const value = draft.value.trim();
      const keepsSecret = draft.type === 'secret' && draft.keepValue && value === '';
      if (keepsSecret && draft.mode === 'edit' && name !== draft.originalName) {
        errors.value = t('secretRenamed');
      } else if (!keepsSecret) {
        if (value === '') errors.value = t('err.empty_value');
        else if (value.length > limits.valueMaxLength) errors.value = t('err.value_too_long', { max: limits.valueMaxLength });
        else if (draft.type === 'number' && (!NUMBER_PATTERN.test(value) || !Number.isFinite(Number(value)))) {
          errors.value = t('err.invalid_number');
        } else if (draft.type === 'boolean' && value !== 'true' && value !== 'false') {
          errors.value = t('err.invalid_boolean');
        }
      }

      if (draft.description.trim().length > limits.descriptionMaxLength) {
        errors.description = t('err.description_too_long', { max: limits.descriptionMaxLength });
      }
      return errors;
    }

    function NavIcon({ size = 16 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('path', { d: 'M5.5 2.5C4 2.5 3.5 3.2 3.5 4.2v1.6c0 .8-.4 1.3-1.2 1.6v.2c.8.3 1.2.8 1.2 1.6v1.6c0 1 .5 1.7 2 1.7' }),
      h('path', { d: 'M10.5 2.5c1.5 0 2 .7 2 1.7v1.6c0 .8.4 1.3 1.2 1.6v.2c-.8.3-1.2.8-1.2 1.6v1.6c0 1-.5 1.7-2 1.7' }),
      h('path', { d: 'M8 6v4' }));
    }

    function VariablesPage({ t }) {
      const [status, setStatus] = useState('loading');
      const [list, setList] = useState([]);
      const [baseline, setBaseline] = useState([]);
      const [issues, setIssues] = useState([]);
      const [loadError, setLoadError] = useState(null);
      const [loadFailure, setLoadFailure] = useState(null);
      const [limits, setLimits] = useState(DEFAULT_LIMITS);
      const [draft, setDraft] = useState(null);
      const [dirty, setDirty] = useState(false);
      const [saving, setSaving] = useState(false);
      const [notice, setNotice] = useState(null);
      const [rowErrors, setRowErrors] = useState({});
      const [confirmRemove, setConfirmRemove] = useState(-1);
      const [confirmDiscard, setConfirmDiscard] = useState(false);
      const [search, setSearch] = useState('');
      const [page, setPage] = useState(1);
      const mounted = useRef(true);
      const addRef = useRef(null);
      const nameRef = useRef(null);
      const dialogRef = useRef(null);
      const confirmCancelRef = useRef(null);
      const discardCancelRef = useRef(null);
      const noticeRef = useRef(null);

      useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
      }, []);

      const focus = (ref) => {
        try { ref.current?.focus?.(); } catch { /* a detached control simply keeps focus where it is */ }
      };

      const applyServer = useCallback((data) => {
        if (!mounted.current) return;
        const fresh = toList(data?.variables);
        setList(fresh);
        setBaseline(fresh);
        setIssues(Array.isArray(data?.issues) ? data.issues : []);
        setLoadError(data?.loadError ?? null);
        if (data?.limits !== null && typeof data?.limits === 'object') {
          setLimits({ ...DEFAULT_LIMITS, ...data.limits });
        }
        setRowErrors({});
        setLoadFailure(null);
        setStatus('ready');
      }, []);

      const load = useCallback(async () => {
        setStatus('loading');
        try {
          const response = await fetch(API, { credentials: 'same-origin', cache: 'no-store' });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          applyServer(await response.json());
          if (mounted.current) {
            // A fresh read replaces the local list, so nothing is left unsaved.
            setDirty(false);
            setConfirmRemove(-1);
            setConfirmDiscard(false);
          }
        } catch (error) {
          if (!mounted.current) return;
          setLoadFailure(t('loadFailed', { status: error?.message ?? 'network' }));
          setStatus('error');
        }
      }, [applyServer, t]);

      useEffect(() => { load(); }, [load]);

      // An opened form takes focus so it is never below the fold.
      const draftKey = draft === null ? 'closed' : `${draft.mode}:${draft.index}`;
      useEffect(() => {
        if (draft !== null) focus(nameRef);
      }, [draftKey]);

      // Escape closes the dialog; focus stays inside it while it is open.
      // Guard the DOM APIs so the client module also loads in a non-browser test harness.
      useEffect(() => {
        if (draft === null || typeof document === 'undefined') return undefined;
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeDraft();
          } else if (event.key === 'Tab' && dialogRef.current !== null && typeof dialogRef.current.querySelectorAll === 'function') {
            const focusable = dialogRef.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)');
            if (focusable.length === 0) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
          }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
      }, [draft]);

      // The delete confirmation is its own dialog: Escape cancels it and the
      // cancel button takes focus when it opens.
      useEffect(() => {
        if (confirmRemove < 0) return undefined;
        focus(confirmCancelRef);
        if (typeof document === 'undefined') return undefined;
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setConfirmRemove(-1);
          }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
      }, [confirmRemove]);

      // The discard confirmation is a dialog too: Escape cancels it and the
      // cancel button takes focus when it opens.
      useEffect(() => {
        if (!confirmDiscard) return undefined;
        focus(discardCancelRef);
        if (typeof document === 'undefined') return undefined;
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setConfirmDiscard(false);
          }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
      }, [confirmDiscard]);

      const openAdd = () => {
        setNotice(null);
        setConfirmRemove(-1);
        setDraft({
          mode: 'add', index: -1, originalName: '', name: '', type: 'string', value: '', description: '',
          enabled: true, keepValue: false, reveal: false, errors: {}, originalMasked: false, originalSecret: null,
        });
      };

      const openEdit = (index) => {
        const item = list[index];
        setNotice(null);
        setConfirmRemove(-1);
        const draftBase = {
          mode: 'edit', index, originalName: item.name, name: item.name, type: item.type,
          value: item.masked ? '' : item.value,
          description: item.description, enabled: item.enabled,
          keepValue: item.masked, reveal: false, errors: {},
          secretLoading: item.masked === true, secretError: null,
          originalMasked: item.masked === true, originalSecret: null,
        };
        setDraft(draftBase);
        if (item.masked !== true) return;
        // The list never carries a secret. Ask for this one value only when the
        // user opens it for editing, so the field shows dots and can be revealed.
        const stillEditing = (current) => current !== null && current.mode === 'edit'
          && current.index === index && current.originalName === item.name;
        fetch(`${API}?reveal=${encodeURIComponent(item.name)}`, { credentials: 'same-origin', cache: 'no-store' })
          .then(async (response) => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            if (data?.ok !== true || typeof data.value !== 'string') throw new Error('bad reveal');
            if (!mounted.current) return;
            setDraft((current) => (stillEditing(current) && current.secretLoading === true && current.value === ''
              ? { ...current, value: data.value, keepValue: false, secretLoading: false, secretError: null, originalSecret: data.value }
              : current));
          })
          .catch(() => {
            if (!mounted.current) return;
            setDraft((current) => (stillEditing(current)
              ? { ...current, secretLoading: false, secretError: t('secretLoadFailed') }
              : current));
          });
      };

      const closeDraft = () => {
        setDraft(null);
        focus(addRef);
      };

      const commitDraft = () => {
        const errors = validateDraft(t, draft, list, limits);
        if (Object.keys(errors).length > 0) {
          setDraft({ ...draft, errors });
          return;
        }
        const keptEmptySecret = draft.type === 'secret' && draft.keepValue && draft.value.trim() === '';
        // A stored secret that was revealed for editing and left unchanged stays
        // masked in the local list, so the discard summary sees no value change.
        const unchangedStoredSecret = draft.mode === 'edit' && draft.originalMasked === true
          && draft.type === 'secret' && typeof draft.originalSecret === 'string'
          && draft.value === draft.originalSecret;
        const keepsSecret = keptEmptySecret || unchangedStoredSecret;
        const entry = {
          name: draft.name.trim(),
          type: draft.type,
          value: keepsSecret ? '' : draft.value.trim(),
          description: draft.description.trim(),
          enabled: draft.enabled,
          masked: keepsSecret,
        };
        setList(draft.mode === 'add'
          ? [...list, entry]
          : list.map((item, index) => (index === draft.index ? entry : item)));
        setDirty(true);
        setNotice(null);
        setRowErrors({});
        setConfirmDiscard(false);
        closeDraft();
      };

      /** Open the delete confirmation dialog for one variable. */
      const askRemove = (index) => {
        setNotice(null);
        setConfirmRemove(index);
      };

      /** Delete the confirmed variable from the local list (pending Save). */
      const confirmRemoveAt = (index) => {
        setList(list.filter((_, position) => position !== index));
        setDirty(true);
        setNotice(null);
        setRowErrors({});
        setConfirmRemove(-1);
        setConfirmDiscard(false);
        focus(addRef);
      };

      const toggleRow = (index) => {
        setList(list.map((item, position) => (position === index ? { ...item, enabled: !item.enabled } : item)));
        setDirty(true);
        setNotice(null);
        setConfirmRemove(-1);
        setConfirmDiscard(false);
      };

      const save = async () => {
        setSaving(true);
        setNotice(null);
        setRowErrors({});
        setConfirmRemove(-1);
        setConfirmDiscard(false);
        const submitted = toWire(list);
        try {
          const response = await fetch(API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ variables: submitted }),
          });
          const data = await response.json().catch(() => null);
          if (data?.ok === true) {
            applyServer(data);
            setDirty(false);
            setNotice({ kind: 'ok', text: t('saved') });
            focus(noticeRef);
          } else {
            const errors = Array.isArray(data?.errors) ? data.errors : [];
            const map = {};
            for (const item of errors) {
              if (typeof item?.index === 'number' && item.index >= 0) map[item.index] = issueText(t, item);
            }
            setRowErrors(map);
            setNotice({
              kind: 'error',
              text: errors.length > 0
                ? issueText(t, errors[0])
                : data?.message ?? t('saveFailed', { status: response.status }),
            });
          }
        } catch {
          // The Host reloads this plugin while it writes its configuration, so a
          // transport failure can hide a save that did land: re-read and compare.
          try {
            const fresh = await fetch(API, { credentials: 'same-origin', cache: 'no-store' });
            const data = await fresh.json();
            if (sameList(toList(data?.variables), submitted)) {
              applyServer(data);
              setDirty(false);
              setNotice({ kind: 'ok', text: t('saved') });
              focus(noticeRef);
            } else {
              // Keep the user's list: the write did not land as submitted.
              setNotice({ kind: 'error', text: t('saveUnconfirmed') });
            }
          } catch {
            setNotice({ kind: 'error', text: t('saveFailed', { status: 'network' }) });
          }
        } finally {
          if (mounted.current) setSaving(false);
        }
      };

      const discard = () => {
        if (status === 'error') {
          load();
          return;
        }
        if (dirty) {
          setConfirmDiscard(true);
          return;
        }
        setDraft(null);
        setNotice(null);
        load();
      };

      const confirmDiscardNow = () => {
        setConfirmDiscard(false);
        setDraft(null);
        setNotice(null);
        load();
      };

      const locked = saving || draft !== null || confirmRemove >= 0 || confirmDiscard || status !== 'ready';

      const rowView = (item, index) => {
        return h('li', {
          key: `${item.name}:${index}`,
          className: 'dshv-row',
          'data-testid': `row-${index}`,
          'data-enabled': item.enabled ? 'true' : 'false',
        },
        h('div', { className: 'dshv-cell dshv-cell-name' },
          h('span', { className: 'dshv-name', title: item.name }, item.name),
          h('span', { className: 'dshv-type' }, t(`type.${item.type}`))),
        h('div', { className: 'dshv-cell dshv-cell-actions' },
          h('button', {
            type: 'button', className: 'dshv-switch', role: 'switch',
            'aria-checked': item.enabled ? 'true' : 'false',
            'aria-label': t('enabledFor', { name: item.name }),
            title: t('enabled'),
            'data-testid': `toggle-${index}`,
            disabled: locked,
            onClick: () => toggleRow(index),
          }, h('span', { className: 'dshv-switch-thumb' })),
          h('button', {
            type: 'button', className: 'dshv-btn dshv-btn-compact', 'data-testid': `edit-${index}`,
            'aria-label': t('editFor', { name: item.name }),
            disabled: locked,
            onClick: () => openEdit(index),
          }, t('edit')),
          h('button', {
            type: 'button', className: 'dshv-btn dshv-btn-compact', 'data-variant': 'danger',
            'data-testid': confirmRemove === index ? `confirm-remove-${index}` : `remove-${index}`,
            'aria-label': t('removeFor', { name: item.name }),
            disabled: locked,
            onClick: () => askRemove(index),
          }, t('remove'))),
        h('div', { className: 'dshv-cell dshv-cell-desc' },
          h('span', {
            className: item.description === '' ? 'dshv-desc dshv-desc-empty' : 'dshv-desc',
            'data-testid': `desc-${index}`,
            title: item.description === '' ? undefined : item.description,
          }, item.description === '' ? '—' : item.description)),
        rowErrors[index] === undefined
          ? null
          : h('div', { className: 'dshv-error dshv-row-error', role: 'alert', 'data-testid': `row-error-${index}` }, rowErrors[index]));
      };

      const FORM_FIELDS = ['name', 'type', 'value', 'description'];
      const FORM_LABELS = { name: 'dialogName', type: 'typeLabel', value: 'dialogValue', description: 'dialogDesc' };

      const draftView = () => {
        if (draft === null) return null;
        const update = (key, patch) => setDraft({ ...draft, ...patch, errors: { ...draft.errors, [key]: undefined } });
        const isSecret = draft.type === 'secret';
        const keepsSecret = isSecret && draft.keepValue;
        const editing = draft.mode === 'edit';
        // A stored secret the user has not chosen to show always reads as the
        // same ten dots, whatever its real length. "显示" swaps in the real value.
        const maskedStored = isSecret && !draft.reveal && editing && draft.value !== '';
        const invalid = (key) => (draft.errors[key] === undefined ? undefined : 'true');
        const describedBy = (key) => (draft.errors[key] === undefined ? undefined : `dshv-${key}-error`);
        const valueControl = draft.type === 'boolean'
          ? h('select', {
            className: 'dshv-select', 'data-testid': 'field-value', value: draft.value,
            'aria-label': t('valueLabel'),
            'aria-invalid': invalid('value'),
            'aria-describedby': describedBy('value'),
            onChange: (event) => update('value', { value: event.target.value }),
          },
          h('option', { value: '' }, t('boolChoose')),
          h('option', { value: 'true' }, 'true'),
          h('option', { value: 'false' }, 'false'))
          : h('input', {
            className: 'dshv-input',
            'data-testid': 'field-value',
            type: isSecret && !draft.reveal && !maskedStored ? 'password' : 'text',
            value: maskedStored ? t('secretMasked') : draft.value,
            readOnly: maskedStored,
            placeholder: keepsSecret ? t(draft.secretLoading ? 'secretLoading' : 'secretKeep') : t('valuePlaceholder'),
            autoComplete: 'off',
            spellCheck: false,
            'aria-label': t('valueLabel'),
            'aria-invalid': invalid('value'),
            'aria-describedby': describedBy('value'),
            onChange: (event) => {
              if (maskedStored) return;
              update('value', {
                value: event.target.value,
                keepValue: event.target.value === '' ? draft.keepValue : false,
              });
            },
          });
        const errorKeys = FORM_FIELDS.filter((key) => draft.errors[key] !== undefined);
        // Name and type are fixed once the variable exists: only a new variable
        // can choose them; editing changes the value and the description.
        const nameControl = editing
          ? h('span', { className: 'dshv-readonly', 'data-testid': 'field-name-static', title: draft.name }, draft.name)
          : h('input', {
            className: 'dshv-input', 'data-testid': 'field-name', value: draft.name,
            ref: nameRef,
            placeholder: t('namePlaceholder'), autoComplete: 'off', spellCheck: false,
            'aria-label': t('nameLabel'),
            'aria-invalid': invalid('name'),
            'aria-describedby': describedBy('name'),
            onChange: (event) => update('name', { name: event.target.value }),
          });
        const typeControl = editing
          ? h('span', { className: 'dshv-readonly', 'data-testid': 'field-type-static' }, t(`type.${draft.type}`))
          : h('select', {
            className: 'dshv-select', 'data-testid': 'field-type', value: draft.type,
            'aria-label': t('typeLabel'),
            'aria-invalid': invalid('type'),
            'aria-describedby': describedBy('type'),
            onChange: (event) => {
              const type = event.target.value;
              update('type', {
                type,
                // A boolean keeps a value it can use and drops one it cannot.
                value: type === 'boolean' && draft.value !== 'true' && draft.value !== 'false' ? '' : draft.value,
                keepValue: type === 'secret' ? draft.keepValue : false,
                reveal: type === 'secret' ? draft.reveal : false,
              });
            },
          }, TYPES.map((type) => h('option', { key: type, value: type }, t(`type.${type}`))));

        return h('section', { className: 'dshv-dialog-form', 'data-testid': 'form' },
          h('div', {
            className: 'dshv-mask', role: 'presentation', 'data-testid': 'dialog-mask',
            onMouseDown: (event) => { if (event.target === event.currentTarget) closeDraft(); },
          },
          h('div', {
            className: 'dshv-dialog', role: 'dialog', 'aria-modal': 'true',
            'aria-label': t(draft.mode === 'add' ? 'createTitle' : 'editTitle'),
            ref: dialogRef,
          },
          h('div', { className: 'dshv-dialog-head' },
            h('h3', { className: 'dshv-title' }, t(draft.mode === 'add' ? 'createTitle' : 'editTitle')),
            h('button', {
              type: 'button', className: 'dshv-btn dshv-dialog-close', 'data-testid': 'cancel',
              'aria-label': t('closeDialog'), onClick: closeDraft,
            }, '×')),
          h('p', { className: 'dshv-hint', 'data-testid': 'form-hint' }, t('formHint')),
          h('div', { className: 'dshv-form-grid' },
            h('span', { className: 'dshv-form-label', 'data-testid': 'label-name' }, t('dialogName')),
            h('div', { className: 'dshv-form-row', 'data-testid': 'row-name' },
              h('div', { className: 'dshv-cell dshv-form-name' }, nameControl),
              h('div', { className: 'dshv-cell dshv-form-type', 'data-testid': 'cell-type' }, typeControl)),
            h('span', { className: 'dshv-form-label', 'data-testid': 'label-value' }, t('dialogValue')),
            h('div', { className: 'dshv-form-row', 'data-testid': 'row-value' },
              valueControl,
              isSecret && !(keepsSecret && draft.value === '')
                ? h('button', {
                  type: 'button', className: 'dshv-btn dshv-btn-compact dshv-form-reveal', 'data-testid': 'reveal',
                  'aria-pressed': draft.reveal ? 'true' : 'false',
                  onClick: () => setDraft({ ...draft, reveal: !draft.reveal }),
                }, t(draft.reveal ? 'hide' : 'reveal'))
                : null,
              draft.secretError
                ? h('span', { className: 'dshv-error', role: 'alert', 'data-testid': 'secret-error' }, draft.secretError)
                : null),
            h('span', { className: 'dshv-form-label', 'data-testid': 'label-desc' }, t('dialogDesc')),
            h('div', { className: 'dshv-form-row', 'data-testid': 'row-desc' },
              h('input', {
                className: 'dshv-input', 'data-testid': 'field-description',
                value: draft.description, placeholder: t('descPlaceholder'),
                'aria-label': t('descLabel'),
                'aria-invalid': invalid('description'),
                'aria-describedby': describedBy('description'),
                onChange: (event) => update('description', { description: event.target.value }),
              })),
            h('span', { className: 'dshv-form-label', 'data-testid': 'label-actions' }, ''),
            h('div', { className: 'dshv-form-row', 'data-testid': 'row-actions' },
              h('button', {
                type: 'button', className: 'dshv-btn dshv-btn-compact', 'data-variant': 'primary',
                'data-testid': 'commit', onClick: commitDraft,
              }, t('save')))),
          errorKeys.length === 0
            ? null
            : h('div', { className: 'dshv-form-errors' },
              errorKeys.map((key) => h('div', {
                key, className: 'dshv-error', role: 'alert', id: `dshv-${key}-error`, 'data-testid': `error-${key}`,
              }, `${t(FORM_LABELS[key])}：${draft.errors[key]}`))))));
      };

      const confirmView = () => {
        if (confirmRemove < 0 || confirmRemove >= list.length) return null;
        const target = list[confirmRemove];
        return h('div', {
          className: 'dshv-mask', role: 'presentation', 'data-testid': 'confirm-mask',
          onMouseDown: (event) => { if (event.target === event.currentTarget) setConfirmRemove(-1); },
        },
        h('div', {
          className: 'dshv-dialog', role: 'dialog', 'aria-modal': 'true',
          'aria-label': t('removeTitle'), 'data-testid': 'confirm-dialog',
        },
        h('h3', { className: 'dshv-title' }, t('removeTitle')),
        h('p', { className: 'dshv-hint', 'data-testid': 'confirm-message' }, t('removeQuestion', { name: target.name })),
        h('div', { className: 'dshv-dialog-actions' },
          h('button', {
            type: 'button', className: 'dshv-btn dshv-btn-compact', 'data-testid': 'cancel-remove',
            ref: confirmCancelRef, onClick: () => setConfirmRemove(-1),
          }, t('removeCancel')),
          h('button', {
            type: 'button', className: 'dshv-btn dshv-btn-compact', 'data-variant': 'danger',
            'data-testid': `confirm-remove-${confirmRemove}`, onClick: () => confirmRemoveAt(confirmRemove),
        }, t('confirmRemove')))));
      };

      const discardView = () => {
        if (!confirmDiscard) return null;
        const changes = describeChanges(baseline, list, t);
        const shown = changes.slice(0, 5);
        const remaining = changes.length - shown.length;
        return h('div', {
          className: 'dshv-mask', role: 'presentation', 'data-testid': 'discard-mask',
          onMouseDown: (event) => { if (event.target === event.currentTarget) setConfirmDiscard(false); },
        },
        h('div', {
          className: 'dshv-dialog', role: 'dialog', 'aria-modal': 'true',
          'aria-label': t('discardTitle'), 'data-testid': 'discard-dialog',
        },
        h('h3', { className: 'dshv-title' }, t('discardTitle')),
        h('p', { className: 'dshv-hint', 'data-testid': 'discard-question' }, t('discardQuestion')),
        shown.length === 0
          ? null
          : h('ul', { className: 'dshv-change-list', 'data-testid': 'discard-changes' },
            shown.map((line, index) => h('li', { key: index, 'data-testid': 'discard-change' }, line))),
        remaining > 0
          ? h('div', { className: 'dshv-change-more', 'data-testid': 'discard-more' }, t('discardMore', { count: remaining }))
          : null,
        h('div', { className: 'dshv-dialog-actions' },
          h('button', {
            type: 'button', className: 'dshv-btn dshv-btn-compact', 'data-testid': 'cancel-discard',
            ref: discardCancelRef, onClick: () => setConfirmDiscard(false),
          }, t('removeCancel')),
          h('button', {
            type: 'button', className: 'dshv-btn dshv-btn-compact', 'data-variant': 'danger',
            'data-testid': 'confirm-discard', onClick: confirmDiscardNow,
          }, t('confirmDiscard')))));
      };

      const banners = [];
      if (loadFailure !== null) {
        banners.push(h('div', {
          key: 'load-failure', className: 'dshv-banner', 'data-kind': 'error', role: 'alert',
          'data-testid': 'load-failure',
        }, loadFailure));
      }
      if (loadError !== null) {
        banners.push(h('div', {
          key: 'load-error', className: 'dshv-banner', 'data-kind': 'warn', role: 'alert',
          'data-testid': 'load-error',
        }, `${t('loadErrorTitle')} ${issueText(t, loadError)}`));
      }
      if (issues.length > 0) {
        banners.push(h('div', {
          key: 'issues', className: 'dshv-banner', 'data-kind': 'warn', 'data-testid': 'issues',
        },
        t('issuesTitle'),
        h('ul', { className: 'dshv-issues' },
          issues.map((item, index) => h('li', { key: index },
            `${item?.name === '' || item?.name === undefined ? `#${(item?.index ?? 0) + 1}` : item.name}: ${issueText(t, item)}`)))));
      }
      if (notice !== null) {
        banners.push(h('div', {
          key: 'notice', className: 'dshv-banner', 'data-kind': notice.kind,
          role: notice.kind === 'error' ? 'alert' : 'status',
          tabIndex: -1, ref: noticeRef, 'data-testid': 'notice',
        }, notice.text));
      }

      let listNode = null;
      let pagerNode = null;
      if (status === 'loading') {
        listNode = h('div', { className: 'dshv-empty', role: 'status', 'data-testid': 'loading' }, t('loading'));
      } else if (status !== 'error') {
        if (list.length === 0) {
          listNode = h('div', { className: 'dshv-empty', 'data-testid': 'empty' }, t('empty'));
        } else {
              const indexed = list.map((item, index) => ({ item, index }))
                .filter(({ item }) => matchesSearch(item, search));
              const pages = Math.max(1, Math.ceil(indexed.length / PAGE_SIZE));
              const currentPage = Math.min(page, pages);
              const start = (currentPage - 1) * PAGE_SIZE;
              const visible = indexed.slice(start, start + PAGE_SIZE);
              listNode = visible.length === 0
                ? h('div', { className: 'dshv-empty', 'data-testid': 'search-empty' }, t('searchEmpty'))
                : h('ul', { className: 'dshv-list', 'data-testid': 'list' },
                  visible.map(({ item, index }) => rowView(item, index)));
              // The pager sits below the scrolling list, so it stays visible while the list scrolls.
              pagerNode = pages > 1 || search !== ''
                ? h('div', { className: 'dshv-pager', 'data-testid': 'pager' },
                  h('button', {
                    type: 'button', className: 'dshv-btn dshv-btn-compact', 'data-testid': 'prev-page',
                    disabled: currentPage <= 1, onClick: () => setPage(currentPage - 1),
                  }, t('prevPage')),
                  h('span', { className: 'dshv-page-info', 'data-testid': 'page-info' },
                    t('pageInfo', { page: currentPage, pages, count: indexed.length })),
                  h('button', {
                    type: 'button', className: 'dshv-btn dshv-btn-compact', 'data-testid': 'next-page',
                    disabled: currentPage >= pages, onClick: () => setPage(currentPage + 1),
                  }, t('nextPage')))
                : null;
        }
      }
      const body = h('div', { className: 'dshv-list-scroll', 'data-testid': 'list-scroll' }, listNode);

      const resetLabel = status === 'error' ? t('retry') : t('discard');

      return h('div', { className: 'dshv-root', 'data-testid': 'root' },
        h('style', null, CSS),
        h('h2', { className: 'dshv-title' }, t('title')),
        h('p', { className: 'dshv-hint' }, t('hint')),
        h('p', { className: 'dshv-hint', 'data-testid': 'mode-note' }, t('modeNote')),
        banners,
        status === 'ready' && list.length > 0
          ? h('div', { className: 'dshv-search-bar' },
            h('input', {
              className: 'dshv-input dshv-search', type: 'search', 'data-testid': 'search',
              value: search, placeholder: t('searchPlaceholder'),
              'aria-label': t('searchLabel'),
              onChange: (event) => {
                setSearch(event.target.value);
                setPage(1);
              },
            }),
            search === ''
              ? null
              : h('button', {
                type: 'button', className: 'dshv-btn dshv-btn-compact', 'data-testid': 'search-clear',
                'aria-label': t('searchClear'), onClick: () => { setSearch(''); setPage(1); },
              }, '×'))
          : null,
        h('div', { className: 'dshv-toolbar' },
          h('button', {
            type: 'button', className: 'dshv-btn', 'data-testid': 'add', ref: addRef, onClick: openAdd,
            disabled: locked,
          }, t('add')),
          h('button', {
            type: 'button', className: 'dshv-btn', 'data-variant': 'primary', 'data-testid': 'save',
            onClick: save, disabled: !dirty || saving || status !== 'ready' || draft !== null,
          }, saving ? t('saving') : t('save')),
          h('button', {
            type: 'button', className: 'dshv-btn', 'data-testid': 'reset', onClick: discard,
            disabled: saving || status === 'loading' || (status !== 'error' && !dirty),
          }, resetLabel),
          dirty ? h('span', { className: 'dshv-dirty', 'data-testid': 'unsaved' }, t('unsaved')) : null,
          status === 'ready'
            ? h('span', { className: 'dshv-count', 'data-testid': 'count' },
              t('count', { count: list.length, max: limits.maxVariables }))
            : null),
        draft !== null && dirty
          ? h('p', { className: 'dshv-hint', 'data-testid': 'save-blocked' }, t('saveBlocked'))
          : null,
        draftView(),
        confirmView(),
        discardView(),
        body,
        pagerNode);
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, DICTIONARIES),
          'dsh-variable: locale',
        );
        const t = ctx.locale.bind(NS);
        // One stable component identity: the owner mounts a stable type and the
        // section owns its own hook slots.
        const Section = (props) => h(VariablesPage, { ...props, t });
        ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: NS, order: 60, label: () => t('nav'), locale: NS },
          Section,
        ));
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
          { name: 'settings.section.icon', id: NS },
          NavIcon,
        ));
      },
    };
  },
});
