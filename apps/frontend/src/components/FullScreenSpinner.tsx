export function FullScreenSpinner(): JSX.Element {
  return (
    <div className="flex h-screen w-full items-center justify-center bg-navy-950">
      <img src="/brand/mark.webp" alt="Loading" width={714} height={426} className="w-24 animate-pulse" />
    </div>
  );
}
