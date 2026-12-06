# ---- 1. build the React UI ----
FROM node:24-alpine AS ui
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- 2. build the Spring Boot jar (bundles frontend/dist as static files) ----
FROM eclipse-temurin:25-jdk AS api
WORKDIR /src/backend
COPY backend/.mvn .mvn
COPY backend/mvnw backend/pom.xml ./
RUN ./mvnw -q -B dependency:go-offline
COPY backend/src src
COPY --from=ui /src/frontend/dist /src/frontend/dist
RUN ./mvnw -q -B -DskipTests package && cp target/*.jar /app.jar

# ---- 3. runtime ----
FROM eclipse-temurin:25-jre
RUN useradd --system --uid 10001 app
USER 10001
COPY --from=api /app.jar /app/app.jar
EXPOSE 8090
# Small, mostly idle service: the serial GC and the C1 compiler only need far less memory, and start faster.
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=60 -XX:+ExitOnOutOfMemoryError -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -Xss512k"
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
