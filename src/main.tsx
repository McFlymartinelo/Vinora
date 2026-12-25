import React from "react"
import ReactDOM from "react-dom/client"
import "./aura/aura.css"
import "./aura/auth/auth.css"
import "./aura/notify/notify.css"
import "./vinora.css"
import "./vinora-shell.css"
import { registerServiceWorker } from "./aura/react"
import { createHttpAuthClient } from "./aura/auth/react"
import { AuthProvider } from "./aura/auth/react"
import { NotifyProvider } from "./aura/notify/react"
import { ThemeProvider } from "./aura/react"
import { App } from "./App"
import { installSounds } from "./shared/sounds"
// En dernier : ces règles adaptent celles des écrans, importées par App.
import "./vinora-tablet.css"

const authClient = createHttpAuthClient({ baseUrl: "/api/auth" })

installSounds()

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider defaultTheme="light" defaultAccent="bordeaux">
      <NotifyProvider appName="VINORA" style="auto">
        <AuthProvider client={authClient}>
          <App />
        </AuthProvider>
      </NotifyProvider>
    </ThemeProvider>
  </React.StrictMode>,
)

if (import.meta.env.PROD) void registerServiceWorker("/sw.js")
