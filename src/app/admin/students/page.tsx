import type { Metadata } from "next"
import { ArrowLeft, Boxes } from "lucide-react"
import { AuthLink as Link } from "@/components/auth/auth-link"
import { StudentListing } from "@/components/students/student-listing"
import { siteConfig } from "@/lib/site"

export const metadata: Metadata = {
  title: "Students",
  description: "Student listing for administrator-managed teacher accounts in StructLab.",
}

/** Account-independent shell. Protected data never enters the server component tree. */
export default function StudentsPage() {
  return (
    <div className="relative flex min-w-0 flex-1 flex-col">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,transparent,rgba(167,139,250,0.4),transparent)]"
      />
      <header className="border-b border-border/70">
        <div className="mx-auto flex min-h-14 w-full max-w-5xl flex-wrap items-center gap-2 px-4 py-1.5 sm:px-6">
          <Link
            href="/"
            aria-label={`${siteConfig.name} playground`}
            className="group flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
          >
            <span className="flex size-7 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary transition-colors group-hover:bg-primary/15">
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
        aria-labelledby="students-title"
        className="mx-auto flex w-full max-w-5xl min-w-0 flex-1 scroll-mt-16 flex-col gap-8 px-4 py-10 sm:px-6 sm:py-14"
      >
        <div className="max-w-xl">
          <p className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/[0.08] px-3 py-1 text-xs font-medium text-primary">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
            Teacher area
          </p>
          <h1
            id="students-title"
            className="mt-5 scroll-mt-16 text-3xl font-semibold tracking-[-0.03em] sm:text-4xl"
          >
            Students
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            View registered names and groups, one page at a time. Access is checked by the service,
            not by your sign-in status alone.
          </p>
        </div>
        <StudentListing />
      </main>
    </div>
  )
}
