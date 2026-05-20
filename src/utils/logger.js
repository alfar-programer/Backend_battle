const levels = {
  info: "\x1b[32m",
  warn: "\x1b[33m",
  error: "\x1b[31m",
  debug: "\x1b[36m",
}

const reset = "\x1b[0m"

const formatMessage = (level, message, meta = {}) => {
  const timestamp = new Date().toISOString()
  const color = levels[level] || reset
  const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : ""
  return `${color}[${timestamp}] [${level.toUpperCase()}]${reset} ${message}${metaStr}`
}

export const logger = {
  info: (message, meta) => console.log(formatMessage("info", message, meta)),
  warn: (message, meta) => console.warn(formatMessage("warn", message, meta)),
  error: (message, meta) => console.error(formatMessage("error", message, meta)),
  debug: (message, meta) => console.debug(formatMessage("debug", message, meta)),
}
