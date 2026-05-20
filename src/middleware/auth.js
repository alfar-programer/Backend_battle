import jwt from "jsonwebtoken"
import { config } from "../config/app.js"
import prisma from "../database/index.js"

export const authenticate = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "")

    if (!token) {
      return res.status(401).json({ success: false, message: "Authentication required" })
    }

    const decoded = jwt.verify(token, config.jwt.secret)
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        username: true,
        email: true,
        role: true,
        avatarUrl: true,
        rating: true,
      },
    })

    if (!user || !user.isActive) {
      return res.status(401).json({ success: false, message: "Invalid or expired token" })
    }

    req.user = user
    next()
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({ success: false, message: "Token expired" })
    }
    return res.status(401).json({ success: false, message: "Invalid token" })
  }
}

export const optionalAuth = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "")
    if (token) {
      const decoded = jwt.verify(token, config.jwt.secret)
      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: { id: true, username: true, email: true, role: true, rating: true },
      })
      if (user) req.user = user
    }
    next()
  } catch {
    next()
  }
}
