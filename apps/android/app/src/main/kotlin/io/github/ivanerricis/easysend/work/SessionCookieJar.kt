package io.github.ivanerricis.easysend.work

import android.webkit.CookieManager
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl

/** The uploads use the session of the WebView. */
class SessionCookieJar : CookieJar {
    override fun loadForRequest(url: HttpUrl): List<Cookie> =
        CookieManager.getInstance().getCookie(url.toString())
            ?.split("; ")
            ?.mapNotNull { Cookie.parse(url, it) }
            .orEmpty()

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        val manager = CookieManager.getInstance()
        for (cookie in cookies) manager.setCookie(url.toString(), cookie.toString())
    }
}
