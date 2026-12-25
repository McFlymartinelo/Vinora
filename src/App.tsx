import { lazy, Suspense, useCallback, useState } from "react"
import { BrandMark } from "./BrandMark"
import { AuthScreen, useAuth } from "./aura/auth/react"
import { AppBar, BottomTabs, Screen, Skeleton } from "./aura/react"
import { DashboardPage } from "./features/dashboard/DashboardPage"
import { InventoryPage } from "./features/bottles/InventoryPage"
import { ProfilePage } from "./features/profile/ProfilePage"
import { initialsOf } from "./features/profile/initials"
import { ScannerPage } from "./features/scanner/ScannerPage"
import { ShoppingAutoSync } from "./features/scanner/ShoppingAutoSync"
import { DatasetAutoSync } from "./features/dataset/DatasetAutoSync"
import { DatasetPage } from "./features/dataset/DatasetPage"
import { AlertScheduleSync } from "./features/alerts/AlertScheduleSync"
import { BadgeCelebrations } from "./features/badges/BadgeCelebrations"
import { AdvisorPage } from "./features/recommendations/AdvisorPage"
import { OnboardingProvider } from "./features/onboarding/OnboardingProvider"
import { OnboardingLayer } from "./features/onboarding/OnboardingLayer"
import { BACK_LEVEL, useBackLayer } from "./shared/useBackLayer"
import { useTabletLayout } from "./shared/useTabletLayout"

const StatisticsPage = lazy(() => import("./features/statistics/StatisticsPage").then((module) => ({ default: module.StatisticsPage })))
const BadgesPage = lazy(() => import("./features/badges/BadgesPage").then((module) => ({ default: module.BadgesPage })))
const QuizPage = lazy(() => import("./features/games/QuizPage").then((module) => ({ default: module.QuizPage })))
const BingoPage = lazy(() => import("./features/games/BingoPage").then((module) => ({ default: module.BingoPage })))
const CalendarPage = lazy(() => import("./features/calendar/CalendarPage").then((module) => ({ default: module.CalendarPage })))
const CellarHealthPage = lazy(() => import("./features/health/CellarHealthPage").then((module) => ({ default: module.CellarHealthPage })))
const FriendsPage = lazy(() => import("./features/friends/FriendsPage").then((module) => ({ default: module.FriendsPage })))

export function App() {
  const { status, user } = useAuth()
  const tablet = useTabletLayout()
  const [tab, setTab] = useState("home")
  const [focusedBottleId, setFocusedBottleId] = useState<number | null>(null)
  const [tasteOnOpen, setTasteOnOpen] = useState(false)
  const [cellarView, setCellarView] = useState<"config" | "locations" | null>(null)
  const [cellarStatus, setCellarStatus] = useState<"too_young" | "mature" | "soon" | "overdue" | null>(null)
  const [cellarBadge, setCellarBadge] = useState<string | null>(null)
  const [datasetOpen, setDatasetOpen] = useState(false)

  const navigateFromOnboarding = useCallback((next: "home" | "scanner") => {
    setCellarView(null)
    setCellarStatus(null)
    setCellarBadge(null)
    setFocusedBottleId(null)
    setDatasetOpen(false)
    setTab(next)
  }, [])

  const signedIn = status !== "loading" && status !== "anonymous"
  useBackLayer(signedIn && tab !== "home", BACK_LEVEL.tab, () => navigateFromOnboarding("home"))
  useBackLayer(signedIn && tab === "profile" && datasetOpen, BACK_LEVEL.view, () => setDatasetOpen(false))

  function openCellarConfig() {
    setCellarStatus(null)
    setCellarBadge(null)
    setFocusedBottleId(null)
    setCellarView("config")
    setTab("cellar")
  }

  function openBottle(id: number, taste = false) {
    setTasteOnOpen(taste)
    setCellarView(null)
    setCellarStatus(null)
    setCellarBadge(null)
    setFocusedBottleId(id)
    setTab("cellar")
  }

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
          logo={<BrandMark className="vinora-mark" />}
        />
      </div>
    )
  }

  return (
    <OnboardingProvider key={user?.id ?? "user"}>
    <div className="aura-app">
      <OnboardingLayer tab={tab} userName={user?.displayName} onNavigate={navigateFromOnboarding} />
      <AlertScheduleSync />
      <ShoppingAutoSync />
      <DatasetAutoSync />
      <BadgeCelebrations onOpenAtlas={() => { setCellarView(null); setCellarStatus(null); setCellarBadge(null); setFocusedBottleId(null); setDatasetOpen(false); setTab("badges") }} />
      <div className="aura-frame">
        {tab === "scanner" && !tablet ? null : <AppBar
          leading={<span className="vinora-logo"><BrandMark className="vinora-mark vinora-mark--appbar" /></span>}
          actions={
            <button
              type="button"
              className="vinora-account"
              aria-label="Ouvrir mon profil"
              title="Mon profil"
              onClick={() => { setDatasetOpen(false); setTab("profile") }}
            >
              {initialsOf(user?.displayName ?? "", user?.email ?? "")}
            </button>
          }
          title="VINORA"
          subtitle={user?.displayName ? `Bonjour, ${user.displayName}` : "Votre cave à vin"}
        />}
        {/* La clé remonte l’écran : chaque onglet s’ouvre en haut, sans hériter du défilement précédent. */}
        <Screen key={datasetOpen ? "dataset" : tab} className={tab === "scanner" ? "vinora-screen--scanner" : undefined}>
          {tab === "home" ? <DashboardPage
              onOpenStatistics={() => setTab("stats")}
              onOpenAdvisor={() => setTab("advisor")}
              onOpenCellar={(status) => { setCellarView(null); setCellarBadge(null); setFocusedBottleId(null); setCellarStatus(status ?? null); setTab("cellar") }}
              onOpenBottle={(id) => openBottle(id)}
              onTasteBottle={(id) => openBottle(id, true)}
              onOpenBadges={() => setTab("badges")}
              onOpenQuiz={() => setTab("quiz")}
              onOpenBingo={() => setTab("bingo")}
              onOpenCalendar={() => setTab("calendar")}
              onOpenHealth={() => setTab("health")}
              onOpenScanner={() => navigateFromOnboarding("scanner")}
              onOpenCellarConfig={openCellarConfig}
            /> : tab === "cellar" ? (
            <InventoryPage
              key={`${cellarStatus ?? "all"}-${cellarBadge ?? "all"}-${cellarView ?? "list"}`}
              initialView={cellarView ?? undefined}
              initialDrinkStatus={cellarStatus ?? undefined}
              initialBadge={cellarBadge ?? undefined}
              initialSelectedId={focusedBottleId}
              initialTasting={tasteOnOpen}
              onInitialSelectionHandled={() => { setFocusedBottleId(null); setTasteOnOpen(false) }}
            />
          ) : tab === "advisor" ? (
            <AdvisorPage onBack={() => setTab("home")} onOpenBottle={(id) => openBottle(id)} />
          ) : tab === "stats" ? (
            <Suspense fallback={<div className="aura-content vinora-statistics"><Skeleton height={36} /><Skeleton height={220} /><span className="aura-sr-only">Chargement des statistiques</span></div>}>
              <StatisticsPage onBack={() => setTab("home")} onOpenBadges={() => setTab("badges")} />
            </Suspense>
          ) : tab === "badges" ? (
            <Suspense fallback={<div className="aura-content"><Skeleton height={36} /><Skeleton height={180} /><span className="aura-sr-only">Chargement de l’atlas des régions</span></div>}>
              <BadgesPage
                onBack={() => setTab("home")}
                onOpenCellar={() => { setCellarView(null); setCellarBadge(null); setCellarStatus(null); setTab("cellar") }}
                onOpenBottlesByRegion={(regionId) => { setCellarView(null); setCellarStatus(null); setFocusedBottleId(null); setCellarBadge(regionId); setTab("cellar") }}
              />
            </Suspense>
          ) : tab === "quiz" ? (
            <Suspense fallback={<div className="aura-content"><Skeleton height={36} /><Skeleton height={260} /><span className="aura-sr-only">Chargement du quiz</span></div>}>
              <QuizPage onBack={() => setTab("home")} onOpenBottle={(id) => openBottle(id)} />
            </Suspense>
          ) : tab === "bingo" ? (
            <Suspense fallback={<div className="aura-content"><Skeleton height={36} /><Skeleton height={320} /><span className="aura-sr-only">Chargement du bingo</span></div>}>
              <BingoPage onBack={() => setTab("home")} onOpenBottle={(id) => openBottle(id)} />
            </Suspense>
          ) : tab === "calendar" ? (
            <Suspense fallback={<div className="aura-content"><Skeleton height={36} /><Skeleton height={220} /><span className="aura-sr-only">Chargement du calendrier</span></div>}>
              <CalendarPage onBack={() => setTab("home")} onOpenBottle={(id) => openBottle(id)} />
            </Suspense>
          ) : tab === "health" ? (
            <Suspense fallback={<div className="aura-content"><Skeleton height={36} /><Skeleton height={190} /><span className="aura-sr-only">Calcul du bilan</span></div>}>
              <CellarHealthPage onBack={() => setTab("home")} onOpenCalendar={() => setTab("calendar")} />
            </Suspense>
          ) : tab === "friends" ? (
            <Suspense fallback={<div className="aura-content"><Skeleton height={36} /><Skeleton height={180} /><span className="aura-sr-only">Chargement des partages</span></div>}>
              <FriendsPage onBack={() => setTab("home")} />
            </Suspense>
          ) : tab === "profile" && datasetOpen ? (
            <DatasetPage onBack={() => setDatasetOpen(false)} />
          ) : tab === "profile" ? (
            <ProfilePage
              onOpenDataset={() => setDatasetOpen(true)}
              onBack={() => setTab("home")}
              onOpenBadges={() => setTab("badges")}
              onOpenFriends={() => setTab("friends")}
              onOpenCellarConfig={openCellarConfig}
              onOpenLocations={() => { setCellarStatus(null); setCellarBadge(null); setFocusedBottleId(null); setCellarView("locations"); setTab("cellar") }}
            />
          ) : <ScannerPage onCreated={(id) => openBottle(id)} />}
        </Screen>
        <BottomTabs
          value={tab === "stats" || tab === "badges" || tab === "advisor" || tab === "profile" || tab === "quiz" || tab === "bingo" || tab === "calendar" || tab === "health" || tab === "friends" ? "home" : tab}
          onChange={(id) => { setTab(id); setCellarStatus(null); setCellarBadge(null); setCellarView(null); setDatasetOpen(false); setTasteOnOpen(false); if (id !== "cellar") setFocusedBottleId(null) }}
          items={[
            { id: "home", label: "Accueil", icon: <HomeGlyph /> },
            { id: "scanner", label: "Scanner", icon: <ScannerTabGlyph />, cta: true },
            { id: "cellar", label: "Ma cave", icon: <CellarGlyph /> },
          ]}
        />
      </div>
    </div>
    </OnboardingProvider>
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
