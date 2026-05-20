import { Router } from "express"
import { authLimiter } from "../../middleware/rateLimiter.js"
import axios from "axios"
import jwt from "jsonwebtoken"
import { config } from "../../config/app.js"
import prismaPkg from "@prisma/client"

const { PrismaClient } = prismaPkg
const prisma = new PrismaClient()

const router = Router()

router.post("/github/login", authLimiter, async (req, res) => {
  res.json({ success: true, message: "GitHub OAuth endpoint - to be implemented" })
})

router.get("/github/callback", authLimiter, async (req, res) => {
  const { code } = req.query
  console.log("[Auth] GitHub callback received. Code:", code ? "present" : "MISSING")

  if (!code) {
    return res.redirect(`${config.cors.origins[0]}/login?error=no_code`)
  }

  try {
    console.log("[Auth] Exchanging code for GitHub access token...")
    const tokenResponse = await axios.post(
      "https://github.com/login/oauth/access_token",
      {
        client_id: config.github.clientId,
        client_secret: config.github.clientSecret,
        code,
      },
      { headers: { Accept: "application/json" } }
    )

    console.log("[Auth] GitHub token response:", JSON.stringify(tokenResponse.data))

    const accessToken = tokenResponse.data.access_token
    if (!accessToken) {
      console.error("[Auth] No access token in response:", tokenResponse.data)
      return res.redirect(`${config.cors.origins[0]}/login?error=github_token_failed`)
    }

    console.log("[Auth] Fetching GitHub user profile...")
    const userResponse = await axios.get("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${accessToken}` },
    })

    const githubUser = userResponse.data
    console.log("[Auth] GitHub user:", githubUser.login, "ID:", githubUser.id)

    const emailResponse = await axios.get("https://api.github.com/user/emails", {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    
    const primaryEmail = emailResponse.data.find((e) => e.primary)?.email || emailResponse.data[0]?.email
    console.log("[Auth] Primary email:", primaryEmail)

    let user = await prisma.user.findUnique({
      where: { githubId: githubUser.id.toString() },
    })
    console.log("[Auth] Existing user by githubId:", user ? user.id : "not found")

    if (!user && primaryEmail) {
      user = await prisma.user.findUnique({
        where: { email: primaryEmail },
      })
      console.log("[Auth] Existing user by email:", user ? user.id : "not found")
    }

    if (!user) {
      console.log("[Auth] Creating new user...")
      user = await prisma.user.create({
        data: {
          githubId: githubUser.id.toString(),
          username: githubUser.login,
          email: primaryEmail || `${githubUser.id}@github.com`,
          avatarUrl: githubUser.avatar_url,
          bio: githubUser.bio || "",
        },
      })
      console.log("[Auth] New user created:", user.id)
    } else if (!user.githubId) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { githubId: githubUser.id.toString(), avatarUrl: user.avatarUrl || githubUser.avatar_url },
      })
    }

    const token = jwt.sign(
      { userId: user.id, role: user.role },
      config.jwt.secret,
      { expiresIn: config.jwt.expiration }
    )

    console.log("[Auth] JWT created. Redirecting to client...")
    res.redirect(`${config.cors.origins[0]}/login?token=${token}`)
  } catch (error) {
    console.error("[Auth] GitHub Auth Error:", error.message)
    console.error("[Auth] Full error:", error.response?.data || error.stack)
    res.redirect(`${config.cors.origins[0]}/login?error=auth_failed`)
  }
})

router.post("/refresh", async (req, res) => {
  res.json({ success: true, message: "Token refresh - to be implemented" })
})

router.post("/logout", async (req, res) => {
  res.json({ success: true, message: "Logout - to be implemented" })
})

export default router
