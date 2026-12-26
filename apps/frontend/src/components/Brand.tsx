import clsx from 'clsx';

/** The logo as supplied by Cloudisoft. For dark backgrounds; its width sets
 * its size. */
export function Brand({ className }: { className?: string }): JSX.Element {
  return (
    <span className={clsx('block', className)}>
      <img src="/brand/logo.webp" alt="CloudiSpace" width={1028} height={548} className="h-auto w-full" />
      <span className="mt-2 block text-center text-xs font-medium text-gold-200">Powered by Cloudisoft</span>
    </span>
  );
}
