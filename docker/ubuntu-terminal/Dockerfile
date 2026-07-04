# Ubuntu LTS base for the interactive terminal container.
FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive \
    TZ=Etc/UTC

RUN apt-get update && apt-get install -y --no-install-recommends \
        bash \
        curl \
        git \
        nano \
        vim \
        python3 \
        python3-pip \
        nodejs \
        npm \
        iputils-ping \
        dnsutils \
        ca-certificates \
        sudo \
    && rm -rf /var/lib/apt/lists/*

# Non-root user the gateway execs into. No password/SSH login is configured;
# the backend reaches this user only via `docker exec -u workspace`.
RUN useradd --create-home --shell /bin/bash --uid 1000 workspace \
    && mkdir -p /home/workspace \
    && chown -R workspace:workspace /home/workspace

# /home/workspace is mounted as a named volume in docker-compose.yml so
# files created by the user (demo/, test.txt, ...) survive container
# restarts and rebuilds of this image.
VOLUME ["/home/workspace"]

WORKDIR /home/workspace
USER workspace

# A minimal, friendly prompt: workspace@ubuntu:~$
RUN echo "PS1='\\u@ubuntu:\\w\\$ '" >> /home/workspace/.bashrc

# No SSH, no exposed ports: this container's only purpose is to sit idle
# so the backend gateway can `docker exec` an interactive bash session
# into it on demand. Container-to-container/host networking for this
# service is intentionally left unpublished (see docker-compose.yml).
CMD ["sleep", "infinity"]
