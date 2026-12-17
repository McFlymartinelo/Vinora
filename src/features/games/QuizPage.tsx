import { useCallback, useEffect, useMemo, useState } from "react"
import { BackButton } from "../../BackButton"
import { Badge, Button, Card, EmptyState, Skeleton } from "../../aura/react"
import "./games.css"

interface QuizQuestion {
  id: string
  kind: "region" | "grape" | "vintage" | "culture"
  prompt: string
  subject: string
  choices: string[]
  answerIndex: number
  explanation: string
  wineId?: number
}

interface Answer {
  index: number
  correct: boolean
}

const LETTERS = ["A", "B", "C", "D"]

export function QuizPage({ onBack, onOpenBottle }: {
  onBack: () => void
  onOpenBottle: (id: number) => void
}) {
  const [questions, setQuestions] = useState<QuizQuestion[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [score, setScore] = useState(0)
  const [streak, setStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [round, setRound] = useState(0)

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/games/quiz", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        signal,
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Le quiz est indisponible.")
      }
      const list = (payload as { questions?: unknown }).questions
      if (!Array.isArray(list) || list.length === 0) throw new Error("Aucune question n’a pu être générée.")
      setQuestions(list as QuizQuestion[])
      setIndex(0)
      setAnswer(null)
      setScore(0)
      setStreak(0)
      setBestStreak(0)
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return
      setError(caught instanceof Error ? caught.message : "Le quiz est indisponible.")
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [round])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const question = questions[index]
  const finished = !loading && !error && questions.length > 0 && index >= questions.length
  const percentage = questions.length > 0 ? Math.round((score / questions.length) * 100) : 0
  const verdict = useMemo(() => {
    if (percentage >= 90) return "Sommelier confirmé : tu connais ta cave sur le bout des étiquettes."
    if (percentage >= 60) return "Belle performance : quelques détails et tu seras imbattable."
    if (percentage >= 30) return "Un bon début : rejoue pour découvrir d’autres bouteilles."
    return "Ta cave a encore des secrets à révéler. Rejoue !"
  }, [percentage])

  function choose(choiceIndex: number) {
    if (answer || !question) return
    const correct = choiceIndex === question.answerIndex
    setAnswer({ index: choiceIndex, correct })
    if (correct) {
      setScore((value) => value + 1)
      setStreak((value) => {
        const next = value + 1
        setBestStreak((best) => Math.max(best, next))
        return next
      })
    } else {
      setStreak(0)
    }
  }

  function next() {
    setAnswer(null)
    setIndex((value) => value + 1)
  }

  function replay() {
    setQuestions([])
    setRound((value) => value + 1)
  }

  return (
    <div className="aura-content vinora-games">
      <BackButton onClick={onBack} />
      <header className="vinora-games__heading">
        <p className="aura-eyebrow">JEU · TA CAVE EN QUESTIONS</p>
        <h1 className="aura-h1">Quiz du sommelier</h1>
        <p className="aura-muted">Région, cépage, millésime… devine ce que tu as en cave.</p>
      </header>

      {loading ? (
        <div aria-live="polite" aria-busy="true" className="aura-stack">
          <Skeleton width="45%" height={14} />
          <Skeleton height={260} />
          <span className="aura-sr-only">Préparation des questions</span>
        </div>
      ) : error || questions.length === 0 ? (
        <EmptyState
          title="Le quiz ne démarre pas"
          description={error ?? "Ajoute quelques bouteilles pour générer des questions."}
          action={<Button onClick={() => { setRound((value) => value + 1) }}>Réessayer</Button>}
        />
      ) : finished ? (
        <Card variant="hero" className="vinora-quiz__result">
          <p className="aura-eyebrow">PARTIE TERMINÉE</p>
          <p className="vinora-quiz__big aura-num">{score}<small>/ {questions.length}</small></p>
          <Badge tone={percentage >= 60 ? "success" : "neutral"}>{percentage} % de bonnes réponses</Badge>
          <p className="vinora-quiz__verdict">{verdict}</p>
          <div className="vinora-quiz__result-stats">
            <div><strong className="aura-num">{bestStreak}</strong><span>meilleure série</span></div>
            <div><strong className="aura-num">{questions.length}</strong><span>questions</span></div>
          </div>
          <Button block onClick={replay}>Rejouer avec d’autres questions</Button>
        </Card>
      ) : question ? (
        <>
          <Card className="vinora-quiz__card">
            <div className="vinora-quiz__top">
              <span className="aura-eyebrow">QUESTION {index + 1} / {questions.length}</span>
              <span className="vinora-quiz__score aura-num">{score} pt{score > 1 ? "s" : ""}</span>
            </div>
            <div className="vinora-quiz__progress" aria-hidden="true">
              <i style={{ width: `${((index + (answer ? 1 : 0)) / questions.length) * 100}%` }} />
            </div>
            <p className="vinora-quiz__subject">{question.subject}</p>
            <h2 className="aura-h2 vinora-quiz__prompt">{question.prompt}</h2>
            <div className="vinora-quiz__choices" role="group" aria-label="Réponses possibles">
              {question.choices.map((choice, choiceIndex) => {
                const isAnswer = answer != null && choiceIndex === question.answerIndex
                const isWrongPick = answer != null && answer.index === choiceIndex && !answer.correct
                return (
                  <button
                    type="button"
                    key={`${choice}-${choiceIndex}`}
                    className="vinora-quiz__choice"
                    data-state={isAnswer ? "correct" : isWrongPick ? "wrong" : answer ? "muted" : "idle"}
                    disabled={answer != null}
                    onClick={() => choose(choiceIndex)}
                  >
                    <span className="vinora-quiz__letter" aria-hidden="true">{LETTERS[choiceIndex]}</span>
                    <span>{choice}</span>
                  </button>
                )
              })}
            </div>
            {answer ? (
              <div className="vinora-quiz__feedback" data-state={answer.correct ? "correct" : "wrong"} role="status">
                <strong>{answer.correct ? "Bonne réponse !" : `Réponse : ${question.choices[question.answerIndex]}`}</strong>
                <span>{question.explanation}</span>
                {streak > 1 && answer.correct ? <span className="vinora-quiz__streak">{streak} bonnes réponses d’affilée</span> : null}
              </div>
            ) : null}
            {answer && question.wineId != null ? (
              <button type="button" className="vinora-games__link" onClick={() => onOpenBottle(question.wineId!)}>
                Voir la fiche de ce vin →
              </button>
            ) : null}
          </Card>
          {answer ? (
            <Button block onClick={next}>{index + 1 >= questions.length ? "Voir mon score" : "Question suivante"}</Button>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
