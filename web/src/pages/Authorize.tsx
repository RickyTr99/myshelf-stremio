// OAuth consent (/authorize?req=…): an AI client (Claude's connector…) asks to use MyShelf. The server checked the
// request; here the user allows or refuses, then the browser goes back to the client.
import { useEffect, useState } from 'react';
import { Check, Loader2, Sparkles, X } from 'lucide-react';
import { InfoTip } from '../components/InfoTip';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useI18n } from '../i18n';
import { BTN_PRIMARY, BTN_SECONDARY, CARD } from '../ui';
import { Gate } from './Login';

interface Request { client: string; redirectHost: string }

export default function Authorize() {
  const { t } = useI18n();
  const id = useSearchParams()[0].get('req') ?? '';
  const [req, setReq] = useState<Request | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null);

  useEffect(() => {
    api<Request>(`/oauth/requests/${encodeURIComponent(id)}`).then(setReq).catch(() => setError(true));
  }, [id]);

  const decide = async (allow: boolean) => {
    setBusy(allow ? 'allow' : 'deny');
    try {
      const r = await api<{ redirect: string }>('/oauth/decision', { method: 'POST', body: { req: id, allow } });
      location.assign(r.redirect);
    } catch {
      setError(true);
      setBusy(null);
    }
  };

  return (
    <Gate>
      {error ? (
        <p className="text-center text-sm text-gray-400">{t('authorize.expired')}</p>
      ) : !req ? (
        <div className="flex justify-center text-gray-400"><Loader2 className="animate-spin" /></div>
      ) : (
        <div className={`${CARD} p-6 flex flex-col gap-5`}>
          <div className="flex flex-col items-center gap-3 text-center">
            <Sparkles size={22} className="text-accent-300" />
            <h1 className="text-lg font-medium text-white break-words">{t('authorize.title', { x: req.client })}</h1>
            <span className="font-mono text-[12px] text-gray-500 break-all">{req.redirectHost}</span>
          </div>
          <ul className="well rounded-lg flex flex-col divide-y divide-white/5 text-sm">
            {(['read', 'edit', 'nuvio'] as const).map((k) => (
              <li key={k} className="flex items-center gap-2.5 px-3 py-2.5 text-gray-200">
                <Check size={16} className="shrink-0 text-accent-300" />
                <span className="flex-1">{t(`authorize.can_${k}`)}</span>
                {k === 'edit' && <InfoTip>{t('authorize.edit_info')}</InfoTip>}
              </li>
            ))}
            {(['keys', 'delete'] as const).map((k) => (
              <li key={k} className="flex items-center gap-2.5 px-3 py-2.5 text-gray-500">
                <X size={16} className="shrink-0" />
                <span className="flex-1">{t(`authorize.cannot_${k}`)}</span>
                {k === 'keys' && <InfoTip>{t('authorize.keys_info')}</InfoTip>}
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={BTN_SECONDARY} disabled={busy !== null} onClick={() => void decide(false)}>
              {busy === 'deny' && <Loader2 size={16} className="animate-spin" />} {t('common.cancel')}
            </button>
            <button type="button" className={BTN_PRIMARY} disabled={busy !== null} onClick={() => void decide(true)}>
              {busy === 'allow' && <Loader2 size={16} className="animate-spin" />} {t('authorize.allow')}
            </button>
          </div>
        </div>
      )}
    </Gate>
  );
}
