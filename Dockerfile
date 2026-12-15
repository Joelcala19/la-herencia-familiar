FROM oven/bun:1
WORKDIR /app
COPY backend/index.ts ./index.ts
EXPOSE 8080
CMD ["bun", "run", "index.ts"]
