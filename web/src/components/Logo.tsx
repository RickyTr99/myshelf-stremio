// MyShelf mark: pause and play standing on a shelf, the play leaning like a book.
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <g className="fill-[oklch(0.68_calc(0.17*var(--accent-c,1))_var(--accent-h,40))] stroke-[oklch(0.68_calc(0.17*var(--accent-c,1))_var(--accent-h,40))]">
        <rect x="2" y="4" width="3.6" height="14.5" rx="1.1" strokeWidth="0" />
        <rect x="7.4" y="4" width="3.6" height="14.5" rx="1.1" strokeWidth="0" />
        <path d="M12.3 4.6 16.4 17.9 21.99 8.89z" strokeWidth="1.2" strokeLinejoin="round" />
      </g>
      <path d="M1.5 20.8h21" className="stroke-gray-900 dark:stroke-gray-100" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2 sm:gap-2.5 [&>svg]:w-8 [&>svg]:h-8 sm:[&>svg]:w-9 sm:[&>svg]:h-9">
      <LogoMark size={36} />
      <span className="font-display font-semibold text-lg sm:text-xl text-gray-900 dark:text-white">MyShelf</span>
    </span>
  );
}
