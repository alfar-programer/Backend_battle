import authRoutes from "./auth/routes.js"
import userRoutes from "./users/routes.js"
import battleRoutes from "./battles/routes.js"
import problemRoutes from "./problems/routes.js"
import leaderboardRoutes from "./leaderboard/routes.js"
import matchmakingRoutes from "./matchmaking/routes.js"
import adminRoutes from "./admin/routes.js"
import webhookRoutes from "./webhooks/routes.js"
import { API_ROUTES } from "@devarena/constants"

export const registerRoutes = (app) => {
  app.use(API_ROUTES.AUTH, authRoutes)
  app.use(API_ROUTES.USERS, userRoutes)
  app.use(API_ROUTES.BATTLES, battleRoutes)
  app.use(API_ROUTES.PROBLEMS, problemRoutes)
  app.use(API_ROUTES.LEADERBOARD, leaderboardRoutes)
  app.use(API_ROUTES.MATCHMAKING, matchmakingRoutes)
  app.use(API_ROUTES.ADMIN, adminRoutes)
  app.use("/api/webhooks", webhookRoutes)

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() })
  })
}
