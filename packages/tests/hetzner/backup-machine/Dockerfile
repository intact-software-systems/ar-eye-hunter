# A server as 01-install-runtime.sh leaves it, as far as its database needs: Ubuntu 24.04, systemd and Ubuntu's PostgreSQL.
FROM ubuntu:24.04
# libssh2 is for a pgBackRest that a test brings along; the package installs it by itself.
RUN apt-get update \
	&& DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
		ca-certificates curl dbus jq libssh2-1t64 openssl postgresql systemd systemd-sysv
STOPSIGNAL SIGRTMIN+3
CMD ["/lib/systemd/systemd"]
