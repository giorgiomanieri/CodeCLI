package com.codecli.android

import org.junit.Assert.assertEquals
import org.junit.Test

class NotificationTargetTest {
    @Test fun `a session opens its own page`() {
        assertEquals("/session/3e5d6d5e-1b41_A", NotificationTarget.path("3e5d6d5e-1b41_A"))
    }

    @Test fun `anything else opens the start page`() {
        for (id in listOf(null, "", "a/../b", "a?x=1", "a#b", "//evil.example", "a b", "a\n", "'+x+'")) {
            assertEquals("/", NotificationTarget.path(id))
        }
    }
}
