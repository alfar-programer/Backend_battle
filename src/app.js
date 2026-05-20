import express from "express"
import cors from "cors"
import helmet from "helmet"
import { config } from "./config/app.js"
import { apiLimiter } from "./middleware/rateLimiter.js"
import { errorHandler, notFoundHandler } from "./middleware/error.js"
import { registerRoutes } from "./modules/index.js"

const app = express()

app.use(helmet())
app.use(
  cors({
    origin: config.cors.origins,
    credentials: true,
  })
)
app.use(express.json({ limit: "10mb" }))
app.use(express.urlencoded({ extended: true }))

app.use("/api", apiLimiter)

registerRoutes(app)

app.use(notFoundHandler)
app.use(errorHandler)

export default app
