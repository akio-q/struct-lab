import type { Metadata } from "next"
import Link from "next/link"
import { ArrowLeft, Boxes, Check } from "lucide-react"
import { RegistrationForm } from "@/components/students/registration-form"
import { siteConfig } from "@/lib/site"

export const metadata: Metadata = {
  title: "Student registration",
  description:
    "Register your name and group for the StructLab roster. No account or password is required.",
}

const HIGHLIGHTS = [
  "No account or password required.",
  "Your name and group are sent only when you submit the form.",
  "Keep the student ID from your confirmation receipt.",
] as const

export default function RegisterPage() {
  return (
    <div className="relative flex flex-1 flex-col">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,transparent,rgba(167,139,250,0.4),transparent)]"
      />

      <header className="relative border-b border-border/70">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-3 px-4 sm:px-6">
          <Link
            href="/"
            aria-label={`${siteConfig.name} playground`}
            className="group flex shrink-0 touch-manipulation items-center gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none pointer-coarse:min-h-11"
          >
            <span className="flex size-7 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-colors group-hover:border-primary/40 group-hover:bg-primary/15">
              <Boxes aria-hidden="true" className="size-4" />
            </span>
            <span translate="no" className="text-[15px] font-semibold tracking-[-0.01em]">
              {siteConfig.name}
            </span>
          </Link>

          <Link
            href="/"
            className="ml-auto inline-flex min-h-9 touch-manipulation items-center gap-1.5 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none pointer-coarse:min-h-11"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Back to playground
          </Link>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        aria-labelledby="register-title"
        className="relative mx-auto flex w-full max-w-5xl flex-1 scroll-mt-16 flex-col px-4 py-10 sm:px-6 sm:py-14 lg:py-20"
      >
        <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:gap-16">
          <section className="max-w-xl">
            <p className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/[0.08] px-3 py-1 text-xs font-medium text-primary">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
              Public registration
            </p>

            <h1
              id="register-title"
              className="mt-5 text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-4xl"
            >
              Student registration
            </h1>

            <p className="mt-4 text-base leading-relaxed text-pretty text-muted-foreground">
              Add your name and group so your teacher can identify you in the StructLab roster.
            </p>

            <ul className="mt-6 grid gap-3">
              {HIGHLIGHTS.map((highlight) => (
                <li key={highlight} className="flex items-start gap-2.5 text-sm text-foreground">
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-success/25 bg-success/10 text-success">
                    <Check aria-hidden="true" className="size-3" />
                  </span>
                  <span className="text-pretty">{highlight}</span>
                </li>
              ))}
            </ul>

            <div className="mt-8 hidden rounded-xl border border-border/70 bg-panel/40 p-4 sm:block">
              <p className="text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                What you need
              </p>
              <p className="mt-1.5 text-sm text-pretty text-foreground">
                Your full name and group identifier. No email, password, or student account.
              </p>
            </div>
          </section>

          <RegistrationForm />
        </div>
      </main>
    </div>
  )
}
