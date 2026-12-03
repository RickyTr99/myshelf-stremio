// Settings → AI: access for AI assistants (MCP). On/off, the address to give the client, personal tokens (shown once,
// with the Claude Code command ready).
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, KeyRound, Loader2, Plug, Plus, Trash2 } from 'lucide-react';
import { peek, remember } from '../memo';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ago } from '../time';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT } from '../ui';
import { ConfirmPopover } from './ConfirmPopover';
import { CopyField } from './CopyField';
import { Field, FieldList, FIELD_CONTROL } from './Field';
import { InfoTip } from './InfoTip';
import { Modal } from './Modal';
import { Toggle } from './Toggle';

interface PersonalToken { id: string; name: string; createdAt: number; lastUsedAt?: number }
interface Grant { id: string; name: string; since: number; lastUsedAt?: number }
interface McpState { enabled: boolean; url: string | null; baseOk: boolean; tokens: PersonalToken[]; clients: Grant[] }

function TokenRow({ tok, icon: Icon, onRevoke }: { tok: PersonalToken; icon: typeof KeyRound; onRevoke: () => void }) {
  const { t, lang } = useI18n();
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="py-2.5 flex items-center gap-3">
      <Icon size={16} className="shrink-0 text-gray-400" />
      <span className="min-w-0 flex-1 flex flex-col">
        <span className="text-sm text-gray-200 truncate">{tok.name}</span>
        <span className="font-mono text-[12px] text-gray-500">
          {tok.lastUsedAt ? t('ai.used', { x: ago(tok.lastUsedAt, lang) }) : t('ai.never_used')}
        </span>
      </span>
      <div className="relative">
        <button type="button" className={`${BTN_SECONDARY} h-8 px-3 text-red-400`} onClick={() => setConfirm((x) => !x)}>
          <Trash2 size={15} /> <span className="hidden sm:inline">{t('ai.revoke')}</span>
        </button>
        <ConfirmPopover
          open={confirm}
          align="right"
          message={t('ai.revoke_confirm', { x: tok.name })}
          confirmLabel={t('ai.revoke')}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            onRevoke();
          }}
        />
      </div>
    </li>
  );
}

/** New token: a name, then the token once (with the Claude Code command). */
function NewToken({ url, onClose, onCreated }: { url: string | null; onClose: () => void; onCreated: (s: PersonalToken[]) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const create = async () => {
    setBusy(true);
    setError(false);
    try {
      const r = await api<{ token: string; tokens: PersonalToken[] }>('/mcp/tokens', { method: 'POST', body: { name: name.trim() } });
      setToken(r.token);
      onCreated(r.tokens);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  const address = url ?? `${location.origin}/mcp`;
  return (
    <Modal size="lg" onClose={onClose}>
      {({ close }) => (
        <div className="p-5 sm:p-6 flex flex-col gap-5">
          <h2 className="font-display text-xl font-medium text-white">{t('ai.new_token')}</h2>
          {token ? (
            <>
              <Field label={t('ai.token')} stacked hint={t('ai.token_once')}>
                <CopyField value={token} />
              </Field>
              <Field label="Claude Code" stacked>
                <CopyField value={`claude mcp add --transport http myshelf ${address} --header "Authorization: Bearer ${token}"`} />
              </Field>
              <div className="flex justify-end">
                <button type="button" className={BTN_PRIMARY} onClick={close}>{t('common.close')}</button>
              </div>
            </>
          ) : (
            <>
              <input
                className={INPUT}
                value={name}
                maxLength={60}
                placeholder={t('ai.token_name')}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && name.trim() && void create()}
              />
              {error && <p className="text-sm text-red-400">{t('common.error')}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" className={BTN_SECONDARY} onClick={close}>{t('common.cancel')}</button>
                <button type="button" className={BTN_PRIMARY} disabled={!name.trim() || busy} onClick={() => void create()}>
                  {busy && <Loader2 size={16} className="animate-spin" />} {t('ai.create')}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

export function AiAccess() {
  const { t } = useI18n();
  const [state, setState] = useState<McpState | null>(() => {
    const s = peek<McpState>('/mcp');
    return s ? { ...s, clients: s.clients ?? [] } : null;
  });
  const [error, setError] = useState(false);
  const [creating, setCreating] = useState(false);
  // Every change is remembered too: the section shown again starts from it.
  useEffect(() => {
    if (state) remember('/mcp', state);
  }, [state]);

  const load = useCallback(() => {
    api<McpState>('/mcp').then((s) => setState({ ...s, clients: s.clients ?? [] })).catch(() => setError(true));
  }, []);
  useEffect(load, [load]);

  if (!state) return error ? <p className="text-sm text-red-400">{t('common.error')}</p> : null;

  const toggle = async (enabled: boolean) => {
    setState({ ...state, enabled });
    try {
      await api('/mcp/settings', { method: 'PUT', body: { enabled } });
    } catch {
      setError(true);
      load();
    }
  };
  const revoke = async (id: string) => {
    try {
      const r = await api<{ tokens: PersonalToken[]; clients: Grant[] }>(`/mcp/grants/${id}`, { method: 'DELETE' });
      setState((s) => s && { ...s, tokens: r.tokens, clients: r.clients });
    } catch {
      setError(true);
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <FieldList>
        <Field label={t('ai.enabled')} hint={t('ai.enabled_info')}>
          <Toggle checked={state.enabled} onChange={(v) => void toggle(v)} label={t('ai.enabled')} />
        </Field>
        {state.enabled && (
          <Field label={t('ai.address')} stacked hint={t('ai.address_info')}>
            {state.url ? <CopyField value={state.url} /> : <span className={`${FIELD_CONTROL} flex items-center font-mono text-gray-500`}>{location.origin}/mcp</span>}
            {!state.baseOk && (
              <span className="flex items-center gap-1.5 text-[13px] text-amber-300">
                <AlertTriangle size={14} /> {t('ai.base_missing')}
                <InfoTip label={t('ai.base_missing')}>{t('ai.base_info')}</InfoTip>
              </span>
            )}
          </Field>
        )}
      </FieldList>

      {state.enabled && (
        <FieldList title={t('ai.clients')}>
          {state.clients.length > 0 ? (
            <ul className="flex flex-col divide-y divide-white/[0.06]">
              {state.clients.map((g) => (
                <TokenRow key={g.id} icon={Plug} tok={{ id: g.id, name: g.name, createdAt: g.since, lastUsedAt: g.lastUsedAt }} onRevoke={() => void revoke(g.id)} />
              ))}
            </ul>
          ) : (
            <div className="py-3 flex items-center gap-2 text-sm text-gray-500">
              {t('ai.no_clients')}
              <InfoTip label={t('ai.clients')}>{t('ai.clients_info')}</InfoTip>
            </div>
          )}
        </FieldList>
      )}

      {state.enabled && (
        <FieldList title={t('ai.tokens')}>
          {state.tokens.length > 0 && (
            <ul className="flex flex-col divide-y divide-white/[0.06]">
              {state.tokens.map((tok) => <TokenRow key={tok.id} icon={KeyRound} tok={tok} onRevoke={() => void revoke(tok.id)} />)}
            </ul>
          )}
          <div className="py-3 flex items-center gap-2">
            <button type="button" className={BTN_SECONDARY} onClick={() => setCreating(true)}>
              <Plus size={16} /> {t('ai.new_token')}
            </button>
            <InfoTip label={t('ai.tokens')}>{t('ai.tokens_info')}</InfoTip>
          </div>
        </FieldList>
      )}
      {error && <p className="text-sm text-red-400">{t('common.error')}</p>}
      {creating && <NewToken url={state.url} onClose={() => setCreating(false)} onCreated={(tokens) => setState((s) => s && { ...s, tokens })} />}
    </div>
  );
}
