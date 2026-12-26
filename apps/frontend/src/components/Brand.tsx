import clsx from 'clsx';

export function Brand({ className }: { className?: string }): JSX.Element {
  return (
    <span className={clsx('block leading-none text-white', className)}>
      <span className="wide block text-[1em] font-extrabold tracking-[-0.045em]">CloudiSpace</span>
      <span className="mt-[0.5em] block text-[max(0.3em,0.75rem)] font-medium text-gold-200">Powered by Cloudisoft</span>
    </span>
  );
}
