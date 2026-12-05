package xyz.cdr.builderlauncher.hub

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HubStoreTest {
    @Test
    fun clearAllEmptiesItemsWhenListenerIsDisconnected() {
        HubStore.replace(listOf(item("1"), item("2")))
        HubStore.dismiss = {}
        HubStore.clearAll()
        assertTrue(HubStore.items.value.isEmpty())
    }

    @Test
    fun clearAllDismissesEachKey() {
        val seen = mutableListOf<String>()
        HubStore.replace(listOf(item("1"), item("2")))
        HubStore.dismiss = { key ->
            seen += key
            HubStore.remove(key)
        }
        HubStore.clearAll()
        assertEquals(listOf("1", "2"), seen)
        assertTrue(HubStore.items.value.isEmpty())
        HubStore.dismiss = {}
    }

    @Test
    fun notificationKeyPrefersSystemSbnKeyAndFallsBackWhenBlank() {
        assertEquals(
            "0|org.thoughtcrime.securesms|42|chat|10234",
            HubMessages.notificationKey(
                sbnKey = "0|org.thoughtcrime.securesms|42|chat|10234",
                packageName = "org.thoughtcrime.securesms",
                notifId = 42,
                tag = "chat",
            ),
        )
        assertEquals(
            "org.thoughtcrime.securesms:42:chat",
            HubMessages.notificationKey(
                sbnKey = null,
                packageName = "org.thoughtcrime.securesms",
                notifId = 42,
                tag = "chat",
            ),
        )
        assertEquals(
            "org.thoughtcrime.securesms:42:null",
            HubMessages.notificationKey(
                sbnKey = "   ",
                packageName = "org.thoughtcrime.securesms",
                notifId = 42,
                tag = null,
            ),
        )
    }

    @Test
    fun hubItemStoresSystemSbnKeyAndDefaultsToKey() {
        val implicit = item("0|org.thoughtcrime.securesms|1|null|10234")
        assertEquals("0|org.thoughtcrime.securesms|1|null|10234", implicit.sbnKey)

        val explicit = HubItem(
            key = "org.thoughtcrime.securesms:1:null",
            source = "Signal",
            title = "Ada",
            body = "hi",
            postedAt = 1L,
            packageName = "org.thoughtcrime.securesms",
            notifId = 1,
            tag = null,
            canInlineReply = true,
            sbnKey = "0|org.thoughtcrime.securesms|1|null|10234",
        )
        assertEquals("0|org.thoughtcrime.securesms|1|null|10234", explicit.sbnKey)
    }

    private fun item(key: String) = HubItem(
        key = key,
        source = "Signal",
        title = "Ada",
        body = "hi",
        postedAt = 1L,
        packageName = "org.thoughtcrime.securesms",
        notifId = 1,
        tag = null,
        canInlineReply = true,
    )
}
