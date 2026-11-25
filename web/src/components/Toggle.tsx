// iOS-style switch.
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={() => onChange(!checked)}
      className={`relative shrink-0 w-11 h-[26px] rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-accent-600 ${
        checked ? 'bg-accent-600 dark:bg-accent-400' : 'bg-gray-200 dark:bg-gray-700'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-[3px] w-5 h-5 rounded-full bg-white shadow transition-all duration-200 ${checked ? 'left-[22px]' : 'left-[3px]'}`}
      />
    </button>
  );
}
