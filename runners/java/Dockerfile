FROM eclipse-temurin:21-jdk-jammy
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
COPY runners/runner.py /opt/runner.py
RUN chmod 555 /opt/runner.py
WORKDIR /workspace
