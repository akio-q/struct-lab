export function PlaygroundSkeleton() {
  return (
    <div role="status" className="flex flex-1 flex-col">
      <span className="sr-only">Loading playground…</span>
      <div
        aria-hidden="true"
        className="sticky top-0 z-40 border-b border-border/70 bg-background/80 backdrop-blur-xl"
      >
        <div className="mx-auto grid min-h-14 w-full max-w-[1440px] grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 px-4 py-1.5 sm:px-6 md:flex md:gap-5 md:py-0">
          <div className="h-7 w-24 animate-pulse rounded-md bg-white/[0.06] motion-reduce:animate-none" />
          <div className="h-[42px] animate-pulse rounded-xl bg-white/[0.04] motion-reduce:animate-none md:w-64 pointer-coarse:h-[54px]" />
          <div className="col-span-2 ml-auto flex items-center gap-2">
            <div className="h-8 w-24 animate-pulse rounded-lg bg-white/[0.04] motion-reduce:animate-none max-md:h-11 pointer-coarse:h-11" />
            <div className="h-8 w-32 animate-pulse rounded-lg bg-white/[0.06] motion-reduce:animate-none max-md:h-11 pointer-coarse:h-11" />
            <div className="size-8 animate-pulse rounded-lg bg-white/[0.04] motion-reduce:animate-none pointer-coarse:size-11" />
          </div>
        </div>
      </div>
      <div
        aria-hidden="true"
        className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-5 px-4 py-5 sm:px-6 sm:py-6 lg:gap-6 lg:py-8"
      >
        <div className="h-8 w-64 animate-pulse rounded-md bg-white/[0.06] motion-reduce:animate-none" />
        <div className="min-h-[420px] flex-1 animate-pulse rounded-2xl border border-border/70 bg-panel/40 motion-reduce:animate-none" />
      </div>
    </div>
  )
}
