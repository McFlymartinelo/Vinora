import { lazy, Suspense, useState } from "react"
import { BrandMark } from "./BrandMark"
import { AuthScreen, useAuth } from "./aura/auth/react"
import { AppBar, BottomTabs, Screen, Skeleton } from "./aura/react"
import { DashboardPage } from "./features/dashboard/DashboardPage"
import { InventoryPage } from "./features/bottles/InventoryPage"
import { ProfilePage } from "./features/profile/ProfilePage"
import { ScannerPage } from "./features/scanner/ScannerPage"
import { ShoppingAutoSync } from "./features/scanner/ShoppingAutoSync"
import { DatasetAutoSync } from "./features/dataset/DatasetAutoSync"
import { DatasetPage } from "./features/dataset/DatasetPage"
import { AlertScheduleSync } from "./features/alerts/AlertScheduleSync"
import { AdvisorPage } from "./features/recommendations/AdvisorPage"

const StatisticsPage = lazy(() => import("./features/statistics/StatisticsPage").then((module) => ({ default: module.StatisticsPage })))

export function App() {
  const { status, user } = useAuth()
  const [tab, setTab] = useState("home")
  const [focusedBottleId, setFocusedBottleId] = useState<number | null>(null)
  const [cellarView, setCellarView] = useState<"config" | "locations" | null>(null)
  const [cellarStatus, setCellarStatus] = useState<"too_young" | "mature" | "soon" | "overdue" | null>(null)
  const [datasetOpen, setDatasetOpen] = useState(false)

  if (status === "loading") {
    return (
      <div className="aura-app">
        <main className="vinora-loading" aria-live="polite" aria-busy="true">
          <BrandMark className="vinora-mark vinora-mark--loading" />
          <span className="vinora-wordmark">VINORA</span>
          <span className="aura-sr-only">Chargement de la session</span>
        </main>
      </div>
    )
  }

  if (status === "anonymous") {
    return (
      <div className="aura-app vinora-auth-shell">
        <AuthScreen
          appName="VINORA"
          tagline="Votre cave, au bon moment."
          initialMode="signin"
          signupCodeLabel="Code d'invitation"
          signupCodeHint="Demande-le à la personne qui t'a partagé VINORA."
          logo={<BrandMark className="vinora-mark" />}
        />
      </div>
    )
  }

  return (
    <div className="aura-app">
      <AlertScheduleSync />
      <ShoppingAutoSync />
      <DatasetAutoSync />
      <div className="aura-frame">
        {tab === "scanner" ? null : <AppBar
          leading={
            <button
              type="button"
              className="vinora-logo"
              aria-label="Ouvrir mon profil"
              title="Mon profil"
              onClick={() => setTab("profile")}
            >
              <BrandMark className="vinora-mark vinora-mark--appbar" />
            </button>
          }
          title="VINORA"
          subtitle={user?.displayName ? `Bonjour, ${user.displayName}` : "Votre cave à vin"}
        />}
        <Screen className={tab === "scanner" && !datasetOpen ? "vinora-screen--scanner" : undefined}>
          {tab === "home" ? <DashboardPage
              onOpenStatistics={() => setTab("stats")}
              onOpenAdvisor={() => setTab("advisor")}
              onOpenCellar={(status) => { setCellarView(null); setFocusedBottleId(null); setCellarStatus(status ?? null); setTab("cellar") }}
              onOpenBottle={(id) => { setCellarView(null); setCellarStatus(null); setFocusedBottleId(id); setTab("cellar") }}
            /> : tab === "cellar" ? (
            <InventoryPage key={`${cellarStatus ?? "all"}-${cellarView ?? "list"}`} initialView={cellarView ?? undefined} initialDrinkStatus={cellarStatus ?? undefined} initialSelectedId={focusedBottleId} onInitialSelectionHandled={() => setFocusedBottleId(null)} />
          ) : tab === "advisor" ? (
            <AdvisorPage onBack={() => setTab("home")} onOpenBottle={(id) => { setFocusedBottleId(id); setTab("cellar") }} />
          ) : tab === "stats" ? (
            <Suspense fallback={<div className="aura-content vinora-statistics"><Skeleton height={36} /><Skeleton height={220} /><span className="aura-sr-only">Chargement des statistiques</span></div>}>
              <StatisticsPage onBack={() => setTab("home")} />
            </Suspense>
          ) : tab === "profile" ? (
            <ProfilePage
              onBack={() => setTab("home")}
              onOpenCellarConfig={() => { setCellarStatus(null); setFocusedBottleId(null); setCellarView("config"); setTab("cellar") }}
              onOpenLocations={() => { setCellarStatus(null); setFocusedBottleId(null); setCellarView("locations"); setTab("cellar") }}
            />
          ) : datasetOpen ? (
            <DatasetPage onBack={() => setDatasetOpen(false)} />
          ) : <ScannerPage
            onOpenDataset={() => setDatasetOpen(true)}
            onCreated={(id) => { setFocusedBottleId(id); setTab("cellar") }}
          />}
        </Screen>
        <BottomTabs
          value={tab === "stats" || tab === "advisor" || tab === "profile" ? "home" : tab}
          onChange={(id) => { setTab(id); setCellarStatus(null); setCellarView(null); if (id !== "scanner") setDatasetOpen(false); if (id !== "cellar") setFocusedBottleId(null) }}
          items={[
            { id: "home", label: "Accueil", icon: <HomeGlyph /> },
            { id: "scanner", label: "Scanner", icon: <ScannerTabGlyph />, cta: true },
            { id: "cellar", label: "Ma cave", icon: <CellarGlyph /> },
          ]}
        />
      </div>
    </div>
  )
}

function HomeGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m3 10 9-7 9 7" />
      <path d="M5 9v11h14V9M9 20v-6h6v6" />
    </svg>
  )
}

function CellarGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 3h8v3l-1.5 2v3c0 2 3 3.5 3 6v1a3 3 0 0 1-3 3h-5a3 3 0 0 1-3-3v-1c0-2.5 3-4 3-6V8L8 6V3Z" />
      <path d="M8 15c2.5 1 5.5 1 8 0" />
    </svg>
  )
}

function ScannerTabGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
      <path d="M7 12h10M9 10v4m3-4v4m3-4v4" />
    </svg>
  )
}
