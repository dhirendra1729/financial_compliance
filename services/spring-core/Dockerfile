FROM maven:3.9-eclipse-temurin-25@sha256:93b8a14ea2f412782e4e842651273b4d903e35cc496284f178fbbe2d67d00976 AS build
WORKDIR /workspace
COPY pom.xml .
RUN mvn -B dependency:go-offline
COPY src ./src
RUN mvn -B package -DskipTests

FROM eclipse-temurin:25-jre-alpine@sha256:69c2a26e9894016e274c880fa542956d005b3755f84db765145185e87405bd89
WORKDIR /app

RUN apk add --no-cache curl \
    && addgroup -g 10001 -S appgroup \
    && adduser -u 10001 -S appuser -G appgroup \
    && mkdir -p /app/rule-packs /tmp/kfs \
    && chown -R 10001:10001 /app /tmp/kfs

COPY --chown=10001:10001 --from=build /workspace/target/*.jar app.jar

USER 10001:10001
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
    CMD curl -sf http://127.0.0.1:8080/actuator/health || exit 1

ENTRYPOINT ["java", "-Djava.io.tmpdir=/tmp/kfs", "-XX:MaxRAMPercentage=70.0", "-jar", "/app/app.jar"]
