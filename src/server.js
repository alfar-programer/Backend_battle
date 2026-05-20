import http from "http"
import app from "./app.js"
import { config } from "./config/app.js"
import { connectDatabase } from "./database/index.js"
import { initializeSocket } from "./sockets/index.js"

const server = http.createServer(app)

const io = initializeSocket(server)

const startServer = async () => {
  await connectDatabase()

  server.listen(config.port, () => {
    console.log(`Server running on port ${config.port}`)
    console.log(`Environment: ${config.nodeEnv}`)
  })
}

process.on("SIGTERM", async () => {
  console.log("SIGTERM received. Shutting down gracefully...")
  server.close(() => {
    console.log("Server closed")
    process.exit(0)
  })
})

process.on("SIGINT", async () => {
  console.log("SIGINT received. Shutting down gracefully...")
  server.close(() => {
    console.log("Server closed")
    process.exit(0)
  })
})

startServer().catch((error) => {
  console.error("Failed to start server:", error)
  process.exit(1)
})
