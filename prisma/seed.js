import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

async function main() {
  console.log("Starting database seed...")

  const existingUser = await prisma.user.findUnique({
    where: { email: "admin@devarena.io" },
  })

  if (existingUser) {
    console.log("Database already seeded.")
    return
  }

  const adminUser = await prisma.user.create({
    data: {
      username: "admin",
      email: "admin@devarena.io",
      role: "ADMIN",
      rating: 1000,
    },
  })

  await prisma.adminUser.create({
    data: {
      userId: adminUser.id,
      permissions: ["*"],
    },
  })

  console.log(`Created admin user: ${adminUser.email}`)

  const sampleProblems = [
    {
      title: "Two Sum",
      slug: "two-sum",
      description: "Given an array of integers, return indices of the two numbers that add up to target.",
      difficulty: "EASY",
      tags: ["arrays", "hash-table"],
    },
    {
      title: "Valid Parentheses",
      slug: "valid-parentheses",
      description: "Given a string of parentheses, determine if it is valid.",
      difficulty: "EASY",
      tags: ["strings", "stack"],
    },
    {
      title: "Maximum Subarray",
      slug: "maximum-subarray",
      description: "Find the contiguous subarray with the largest sum.",
      difficulty: "MEDIUM",
      tags: ["arrays", "dynamic-programming"],
    },
  ]

  for (const problem of sampleProblems) {
    await prisma.problem.create({
      data: problem,
    })
    console.log(`Created problem: ${problem.title}`)
  }

  console.log("Database seed completed successfully.")
}

main()
  .catch((error) => {
    console.error("Seed error:", error)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
