import type { Metadata } from "next"
import { AuthLink as Link } from "@/components/auth/auth-link"
import { ArrowLeft, Boxes, Check } from "lucide-react"
import { LoginFlow } from "@/components/auth/login-flow"
import { siteConfig } from "@/lib/site"

export const metadata: Metadata = {
  title: "Teacher sign-in",
  description:
    "Sign in with your administrator-managed teacher account. Sessions stay in memory in this browser tab.",
}

const HIGHLIGHTS = [
  "Teacher accounts are managed by the administrator.",
  "Sessions are kept in memory in this browser tab.",
  "Reloading the page signs you out.",
] as const

export default function LoginPage() {
  return (
    <div className="relative flex flex-1 flex-col">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,transparent,rgba(167,139,250,0.4),transparent)]"
      />
      <header className="relative border-b border-border/70">
        <div className="mx-auto flex min-h-14 w-full max-w-5xl flex-wrap items-center gap-2 px-4 py-1.5 sm:px-6">
          <Link
            href="/"
            aria-label={`${siteConfig.name} playground`}
            className="group flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
          >
            <span className="flex size-7 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary transition-colors group-hover:border-primary/40 group-hover:bg-primary/15">
              <Boxes aria-hidden="true" className="size-4" />
            </span>
            <span translate="no" className="text-[15px] font-semibold tracking-[-0.01em]">
              {siteConfig.name}
            </span>
          </Link>
          <Link
            href="/"
            className="ml-auto inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Back to playground
          </Link>
        </div>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        aria-labelledby="login-title"
        className="relative mx-auto flex w-full max-w-5xl flex-1 scroll-mt-16 flex-col px-4 py-10 sm:px-6 sm:py-14 lg:py-20"
      >
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:gap-16">
          <section className="max-w-xl min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/[0.08] px-3 py-1 text-xs font-medium text-primary">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
              Teacher access
            </p>
            <h1
              id="login-title"
              className="mt-5 text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-4xl"
            >
              Teacher Sign-In
            </h1>
            <p className="mt-4 text-base leading-relaxed text-pretty text-muted-foreground">
              Use the account provided by your administrator. The public playground is always
              available without signing in.
            </p>
            <ul className="mt-6 grid gap-3">
              {HIGHLIGHTS.map((highlight) => (
                <li key={highlight} className="flex items-start gap-2.5 text-sm text-foreground">
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-success/25 bg-success/10 text-success">
                    <Check aria-hidden="true" className="size-3" />
                  </span>
                  <span className="min-w-0 text-pretty">{highlight}</span>
                </li>
              ))}
            </ul>
          </section>
          <LoginFlow />
        </div>
      </main>
    </div>
  )
}
