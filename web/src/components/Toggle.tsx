// Switch: a recessed track that fills with the accent; the knob stretches while pressed.
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={() => onChange(!checked)}
      className={`group relative shrink-0 w-[38px] h-[22px] rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-accent-400 ${
        checked ? 'bg-accent-400 shadow-[inset_0_1px_2px_rgba(0,0,0,0.25)]' : 'well'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-[3px] h-4 w-4 group-active:w-5 rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.3)] transition-all duration-200 ease-[var(--ease-spring)] ${
          checked ? 'left-[19px] group-active:left-[15px] bg-white' : 'left-[3px] bg-gray-400 dark:bg-gray-500'
        }`}
      />
    </button>
  );
}
