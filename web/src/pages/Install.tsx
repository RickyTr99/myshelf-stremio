import { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, ShieldAlert } from 'lucide-react';
import { api, type ProfileDetail } from '../api';
import { useI18n } from '../i18n';
import { useProfiles } from '../profiles';
import { QrCode } from '../components/QrCode';
import { BTN_SECONDARY, CARD, copyToClipboard } from '../ui';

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
      <input readOnly value={value} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 text-sm font-mono text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-accent-600" />
      <button onClick={copy} className={BTN_SECONDARY} title={t('common.copy')}>
        {copied ? <Check size={16} /> : <Copy size={16} />}
        <span className="hidden sm:inline">{copied ? t('common.copied') : t('common.copy')}</span>
      </button>
    </div>
  );
}

export default function Install() {
  const { t } = useI18n();
  const { current } = useProfiles();
  const [detail, setDetail] = useState<ProfileDetail | null>(null);

  useEffect(() => {
    if (!current) return;
    api<ProfileDetail>(`/profiles/${current.slug}`).then(setDetail).catch(() => setDetail(null));
  }, [current]);

  if (!current) return null;
  const stremio = current.installUrl.replace(/^https?:\/\//, 'stremio://');

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold tracking-tight text-gray-800 dark:text-white">{t('install.title')}</h1>

      <section className={`${CARD} p-4 sm:p-5 flex gap-5`}>
        <div className="min-w-0 flex-1 flex flex-col gap-3">
          <div>
            <h2 className="font-semibold text-gray-800 dark:text-gray-100">{t('install.manifest')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('install.manifest_hint')}</p>
          </div>
          <CopyField value={current.installUrl} />
          <div>
            <a href={stremio} className={BTN_SECONDARY}>
              <ExternalLink size={16} /> {t('install.open_stremio')}
            </a>
          </div>
        </div>
        {/* To open the address on a phone or TV box from the computer's screen: useless on the phone itself. */}
        <figure className="hidden sm:flex shrink-0 flex-col items-center gap-1.5">
          <QrCode text={current.installUrl} label={t('install.qr')} />
          <figcaption className="text-xs text-gray-400">{t('install.qr')}</figcaption>
        </figure>
      </section>

      {detail && (
        <section className={`${CARD} p-4 sm:p-5 flex flex-col gap-3`}>
          <div>
            <h2 className="font-semibold text-gray-800 dark:text-gray-100">{t('install.collections')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('install.collections_hint')}</p>
          </div>
          <CopyField value={detail.collectionsUrl} />
          <div>
            <a href={`${detail.collectionsUrl}?download`} className={BTN_SECONDARY}>
              <Download size={16} /> {t('install.download')}
            </a>
          </div>
        </section>
      )}

      <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
        <ShieldAlert size={16} className="shrink-0" /> {t('install.secret')}
      </p>
    </div>
  );
}
