import { useEffect, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, ChevronRight, Copy, Download, ExternalLink, ShieldAlert } from 'lucide-react';
import { api, type ProfileDetail } from '../api';
import { useI18n } from '../i18n';
import { useProfiles } from '../profiles';
import { QrCode } from '../components/QrCode';
import { InfoTip } from '../components/InfoTip';
import { BTN_SECONDARY, copyToClipboard, H1 } from '../ui';
import { Segmented } from '../components/RowEditor';
import { ago, clientName } from '../time';
import { NuvioSend } from '../components/Nuvio';

function CopyField({ value }: { value: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    setCopied(await copyToClipboard(value));
    setTimeout(() => setCopied(null), 1800);
  };
  return (
    <div className="flex gap-2 items-stretch">
      {/* Selectable on its own: if copying fails the address can still be copied by hand. */}
      <input readOnly value={value} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 h-9 rounded-lg px-3 text-[13px] sm:text-sm font-mono text-gray-700 dark:text-gray-200" />
      <button onClick={copy} className={BTN_SECONDARY} title={t('common.copy')}>
        {copied ? <Check size={16} /> : <Copy size={16} />}
        <span className="hidden sm:inline">{copied ? t('common.copied') : t('common.copy')}</span>
      </button>
    </div>
  );
}

/** Numbered steps; `{x}` in a step is replaced by a highlighted label. */
function Steps({ prefix, count }: { prefix: string; count: number }) {
  const { t } = useI18n();
  return (
    <ol className="flex flex-col gap-2.5">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="flex gap-2.5 sm:gap-3 text-[13px] sm:text-sm text-gray-700 dark:text-gray-200">
          <span className="shrink-0 w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-accent-100 dark:bg-accent-400/20 text-accent-700 dark:text-accent-300 text-[11px] sm:text-xs font-bold flex items-center justify-center">{i + 1}</span>
          <span className="sm:pt-0.5">{t(`install.${prefix}_${i + 1}`)}</span>
        </li>
      ))}
    </ol>
  );
}

export default function Install() {
  const { t, lang } = useI18n();
  const { current } = useProfiles();
  const [detail, setDetail] = useState<ProfileDetail | null>(null);
  const [client, setClient] = useState<'nuvio' | 'stremio'>('nuvio');
  // Linked Nuvio accounts (null while loading): with one, the manual install is folded away.
  const [accounts, setAccounts] = useState<number | null>(null);
  const [manualOpen, setManualOpen] = useState(false);

  useEffect(() => {
    if (!current) return;
    api<ProfileDetail>(`/profiles/${current.slug}`).then(setDetail).catch(() => setDetail(null));
  }, [current]);

  if (!current) return null;
  const stremio = current.installUrl.replace(/^https?:\/\//, 'stremio://');
  const seen = detail?.client.seen;
  const last = seen && Object.values(seen).sort((a, b) => b!.at - a!.at)[0];
  const sync = detail?.collectionsSync;

  return (
    <div className="flex flex-col gap-6 sm:gap-8">
      <div>
        <h1 className={H1}>{t('install.title')}</h1>
        {detail && (
          <p className="mt-2 flex items-center gap-2 text-[13px] text-gray-500 dark:text-gray-400">
            <span className={`w-[7px] h-[7px] rounded-full ${last ? 'bg-emerald-500' : 'bg-gray-400'}`} />
            {last ? t('install.in_use', { client: clientName(last.ua) ?? t('status.a_client'), x: ago(last.at, lang) }) : t('install.not_yet')}
          </p>
        )}
      </div>

      <NuvioSend key={current.slug} slug={current.slug} onAccounts={setAccounts} />

      {accounts === 0 && <h2 className="font-display text-base sm:text-lg font-medium text-gray-400">{t('install.manual')}</h2>}
      {accounts !== null && accounts > 0 && (
        <button
          type="button"
          aria-expanded={manualOpen}
          onClick={() => setManualOpen((v) => !v)}
          className="self-start flex items-center gap-1.5 font-display text-base sm:text-lg font-medium text-gray-400 hover:text-white transition-colors"
        >
          <ChevronRight size={18} className={`transition-transform duration-200 ${manualOpen ? 'rotate-90' : ''}`} />
          {t('install.manual')}
        </button>
      )}

      {accounts !== null && (accounts === 0 || manualOpen) && (
        <div className="grid lg:grid-cols-[1fr_minmax(0,24rem)] gap-x-10 gap-y-6 sm:gap-y-10 items-start stagger animate-fadeIn">
          <div className="flex flex-col gap-4 min-w-0">
            <section className="flex flex-col sm:flex-row gap-4 sm:gap-6 pt-4 border-t border-gray-200 dark:border-white/[0.07]">
              <div className="min-w-0 flex-1 flex flex-col gap-3">
                <h2 className="flex items-center gap-2 font-display text-base sm:text-lg font-medium text-gray-900 dark:text-white">
                  {t('install.manifest')}
                  <InfoTip label={t('install.manifest')}>{t('install.manifest_hint')}</InfoTip>
                </h2>
                <CopyField value={current.installUrl} />
                <div>
                  <a href={stremio} className={BTN_SECONDARY}>
                    <ExternalLink size={16} /> {t('install.open_stremio')}
                  </a>
                </div>
              </div>
              {/* To open the address on a TV box or another phone from this screen. */}
              <figure className="flex shrink-0 flex-col items-center gap-1.5 self-start sm:self-auto [&>svg]:w-32 [&>svg]:h-32 sm:[&>svg]:w-44 sm:[&>svg]:h-44">
                <QrCode text={current.installUrl} label={t('install.qr')} />
                <figcaption className="text-xs text-gray-400">{t('install.qr')}</figcaption>
              </figure>
            </section>

            {detail && (
              <section className="flex flex-col gap-3 pt-4 border-t border-gray-200 dark:border-white/[0.07]">
                <h2 className="flex items-center gap-2 font-display text-base sm:text-lg font-medium text-gray-900 dark:text-white">
                  {t('install.collections')}
                  <InfoTip label={t('install.collections')}>{t('install.collections_hint')}</InfoTip>
                </h2>
                <CopyField value={detail.collectionsUrl} />
                <div className="flex flex-wrap items-center gap-3">
                  <a href={`${detail.collectionsUrl}?download`} className={BTN_SECONDARY}>
                    <Download size={16} /> {t('install.download')}
                  </a>
                  {sync?.current ? (
                    <span className="flex items-center gap-1.5 text-xs text-green-700 dark:text-green-400">
                      <CheckCircle2 size={14} /> {t('collections.sync_ok')}
                      <InfoTip label={t('collections.sync_ok')}>{t('collections.synced', { x: ago(sync.at, lang) })}</InfoTip>
                    </span>
                  ) : (detail.profile.collections?.length ?? 0) > 0 ? (
                    <span className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                      <AlertTriangle size={14} /> {t('collections.sync_old')}
                      <InfoTip label={t('collections.sync_old')}>{sync ? t('collections.outdated', { x: ago(sync.at, lang) }) : t('collections.never_synced')}</InfoTip>
                    </span>
                  ) : null}
                </div>
              </section>
            )}

            <p className="flex items-center gap-2 text-[13px] sm:text-sm text-amber-700 dark:text-amber-400">
              <ShieldAlert size={16} className="shrink-0" /> {t('install.secret')}
              <InfoTip label={t('install.secret')}>{t('install.secret_info')}</InfoTip>
            </p>
          </div>

          <section className="flex flex-col gap-4 lg:pl-10 lg:border-l pt-4 lg:pt-0 border-t lg:border-t-0 border-gray-200 dark:border-white/[0.07]">
            <div className="flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 font-display text-base sm:text-lg font-medium text-gray-900 dark:text-white">
                {t('install.how')}
                <InfoTip label={t('install.how')}>{t(client === 'nuvio' ? 'install.nuvio_note' : 'install.stremio_note')}</InfoTip>
              </h2>
              <Segmented value={client} onChange={setClient} options={[{ value: 'nuvio', label: 'Nuvio' }, { value: 'stremio', label: 'Stremio' }]} />
            </div>
            {client === 'nuvio' ? <Steps prefix="nuvio" count={4} /> : <Steps prefix="stremio" count={3} />}
          </section>
        </div>
      )}
    </div>
  );
}
