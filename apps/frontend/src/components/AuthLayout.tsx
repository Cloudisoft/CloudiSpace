import type { ReactNode } from 'react';
import { Brand } from './Brand';
import { Dawn } from './Dawn';

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }): JSX.Element {
  return (
    <div className="relative min-h-screen overflow-hidden bg-navy-950">
      <Dawn sun={0.24} sunX={0.36} horizon={0.36} drift className="!fixed" />
      <div className="relative mx-auto flex min-h-screen max-w-[1500px] flex-col justify-between gap-10 px-5 py-8 sm:px-10 lg:flex-row lg:items-stretch lg:gap-16 lg:px-16 lg:py-14">
        <Brand className="w-[clamp(13rem,40vw,38rem)] self-center lg:self-start" />
        <div className="w-full max-w-md self-center rounded-2xl bg-white p-7 shadow-2xl shadow-navy-950/60 sm:p-9">
          <h1 className="wide text-2xl font-bold text-ink-900">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-ink-500">{subtitle}</p>}
          <div className="mt-7">{children}</div>
        </div>
      </div>
    </div>
  );
}
