sysctl -qw net.ipv4.ip_forward=1 net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0 net.ipv4.tcp_congestion_control=cubic
ip addr add 10.9.0.1/32 dev lo 2>/dev/null
iptables -P FORWARD ACCEPT 2>/dev/null; true
