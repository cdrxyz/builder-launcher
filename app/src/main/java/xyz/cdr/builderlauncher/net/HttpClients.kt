package xyz.cdr.builderlauncher.net

import okhttp3.CookieJar
import okhttp3.Dns
import okhttp3.OkHttpClient
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit

object HttpClients {
    val shared: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .followSslRedirects(false)
            .build()
    }

    val publicOnlyDns: Dns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val addresses = Dns.SYSTEM.lookup(hostname)
            val filtered = addresses.filter { isPublicAddress(it) }
            if (filtered.isEmpty()) throw UnknownHostException("Blocked non-public address for $hostname")
            return filtered
        }
    }

    internal fun isPublicAddress(addr: InetAddress): Boolean {
        if (addr.isAnyLocalAddress ||
            addr.isLoopbackAddress ||
            addr.isLinkLocalAddress ||
            addr.isSiteLocalAddress ||
            addr.isMulticastAddress
        ) {
            return false
        }
        val bytes = addr.address
        if (addr is Inet4Address && bytes.size == 4) {
            val a = bytes[0].toInt() and 0xFF
            val b = bytes[1].toInt() and 0xFF
            val c = bytes[2].toInt() and 0xFF
            if (a == 0 ||
                a == 10 ||
                (a == 100 && b in 64..127) ||
                a == 127 ||
                (a == 169 && b == 254) ||
                (a == 172 && b in 16..31) ||
                (a == 192 && b == 0 && c == 0) ||
                (a == 192 && b == 168) ||
                (a == 198 && (b == 18 || b == 19)) ||
                a >= 224
            ) {
                return false
            }
            return true
        }
        if (addr is Inet6Address && bytes.size == 16) {
            val first = bytes[0].toInt() and 0xFF
            // Block IPv6 ULA (fc00::/7) and link-local (fe80::/10)
            if ((first and 0xFE) == 0xFC) return false
            if (first == 0xFE && ((bytes[1].toInt() and 0xC0) == 0x80)) return false
            // Block IPv4-mapped IPv6 (::ffff:0:0/96) pointing to private IPv4
            val isV4Mapped = (0..9).all { bytes[it].toInt() == 0 } &&
                (bytes[10].toInt() and 0xFF) == 0xFF &&
                (bytes[11].toInt() and 0xFF) == 0xFF
            if (isV4Mapped) {
                val v4 = InetAddress.getByAddress(bytes.copyOfRange(12, 16))
                return isPublicAddress(v4)
            }
            return true
        }
        return false
    }

    fun derived(
        connectSec: Long = 10,
        readSec: Long = 10,
        writeSec: Long? = null,
        cookieJar: CookieJar? = null,
    ): OkHttpClient = shared.newBuilder().apply {
        connectTimeout(connectSec, TimeUnit.SECONDS)
        readTimeout(readSec, TimeUnit.SECONDS)
        if (writeSec != null) writeTimeout(writeSec, TimeUnit.SECONDS)
        if (cookieJar != null) cookieJar(cookieJar)
    }.build()
}
