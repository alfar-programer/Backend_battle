import jwt from "jsonwebtoken"
import { config } from "../config/app.js"

export const generateToken = (user) => {
  return jwt.sign(
    {
      userId: user.id,
      role: user.role,
    },
    config.jwt.secret,
    { expiresIn: config.jwt.expiration }
  )
}

export const verifyToken = (token) => {
  return jwt.verify(token, config.jwt.secret)
}
