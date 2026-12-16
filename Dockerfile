FROM node:24-bookworm-slim AS frontend
WORKDIR /src/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
COPY data/ /src/data/
RUN npm run typecheck && npm test && npm run build

FROM rust:bookworm AS rust-build
WORKDIR /src
COPY rust/ ./rust/
COPY data/ ./data/
RUN cargo test --manifest-path rust/Cargo.toml --locked && cargo build --manifest-path rust/Cargo.toml --locked --release

FROM debian:bookworm-slim AS rust-runtime
WORKDIR /app
COPY --from=rust-build /src/rust/target/release/joulutori-wayfinder ./
COPY --from=frontend /src/web/dist ./web
COPY data/ ./data
USER 10001:10001
EXPOSE 7991
ENTRYPOINT ["/app/joulutori-wayfinder"]

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS dotnet-build
WORKDIR /src
COPY dotnet/Wayfinder.csproj .
RUN dotnet restore
COPY dotnet/ .
RUN dotnet publish --no-restore -c Release -o /publish

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS dotnet-runtime
WORKDIR /app
ENV ASPNETCORE_URLS=http://+:7992
COPY --from=dotnet-build /publish/ ./
COPY --from=frontend /src/web/dist ./web
COPY data/ ./data
USER 10001:10001
EXPOSE 7992
ENTRYPOINT ["dotnet","Wayfinder.dll"]

FROM nginx:1.30.9-alpine AS compare
COPY infra/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend /src/web/dist /usr/share/nginx/html
EXPOSE 8080

FROM postgres:17-bookworm AS db-setup
RUN apt-get update && apt-get install -y --no-install-recommends python3 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY db/ ./db/
COPY data/market.json ./data/market.json
ENTRYPOINT ["python3", "/app/db/setup.py"]
