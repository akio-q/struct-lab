"use client"

import Link from "next/link"
import { Boxes, CodeXml, LogIn, UserPlus } from "lucide-react"
import { StructureTabs } from "@/components/shell/structure-tabs"
import { Button } from "@/components/ui/button"
import { siteConfig } from "@/lib/site"
import type { StructureId } from "@/lib/structures/types"

export interface AppHeaderProps {
  structureId: StructureId
  onStructureChange: (value: StructureId) => void
}

export function AppHeader({ structureId, onStructureChange }: AppHeaderProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/80 backdrop-blur-xl">
      <div className="mx-auto grid min-h-14 w-full max-w-[1440px] grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 px-4 py-1.5 sm:px-6 md:flex md:gap-5 md:py-0">
        <Link
          href="/"
          className="group flex shrink-0 touch-manipulation items-center gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none pointer-coarse:min-h-11"
        >
          <span className="flex size-7 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-colors group-hover:border-primary/40 group-hover:bg-primary/15">
            <Boxes aria-hidden="true" className="size-4" />
          </span>
          <span className="text-[15px] font-semibold tracking-[-0.01em]">{siteConfig.name}</span>
        </Link>

        <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-border md:block" />

        <StructureTabs
          value={structureId}
          onValueChange={onStructureChange}
          className="min-w-0 [scrollbar-width:none] overflow-x-auto overscroll-x-contain [&::-webkit-scrollbar]:hidden"
        />

        <div className="col-span-2 ml-auto flex shrink-0 items-center gap-2">
          <nav aria-label="Account" className="flex items-center gap-2">
            <Button asChild variant="secondary" className="max-md:min-h-11 max-md:px-2">
              <Link href="/register">
                <UserPlus aria-hidden="true" />
                Register
              </Link>
            </Button>
            <Button asChild className="max-md:min-h-11 max-md:px-2">
              <Link href="/login">
                <LogIn aria-hidden="true" />
                Teacher Login
              </Link>
            </Button>
          </nav>
          <a
            href={siteConfig.links.github}
            target="_blank"
            rel="noreferrer"
            aria-label="View StructLab on GitHub (opens in a new tab)"
            className="flex size-8 shrink-0 touch-manipulation items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none pointer-coarse:size-11"
          >
            <CodeXml aria-hidden="true" className="size-4" />
          </a>
        </div>
      </div>
    </header>
  )
}
