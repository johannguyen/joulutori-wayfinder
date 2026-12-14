FROM rust:1-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY web ./web
RUN cargo test --locked && cargo build --release --locked --bin joulutori-flow

FROM debian:bookworm-slim
COPY --from=build /app/target/release/joulutori-flow /usr/local/bin/flow-camera
USER 65534:65534
EXPOSE 7983
ENTRYPOINT ["/usr/local/bin/flow-camera"]
