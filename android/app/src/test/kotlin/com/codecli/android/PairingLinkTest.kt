package com.codecli.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingLinkTest {
    private val code = "AAAAAAAAAAAAAAAAAAAA_-"

    @Test fun `reads the link of the QR code`() {
        assertEquals(PairingLink("codecli.example.it", code), PairingLink.parse("  codecli://pair?host=codecli.example.it&code=$code\n"))
    }

    @Test fun `refuses anything else`() {
        listOf(
            "", "codecli.example.it",
            "https://pair?host=codecli.example.it&code=$code",
            "codecli://pair?host=codecli.example.it:8443&code=$code",
            "codecli://pair?host=codecli.example.it/x&code=$code",
            "codecli://pair?host=a@codecli.example.it&code=$code",
            "codecli://pair?host=codecli example.it&code=$code",
            "codecli://pair?host=192.168.1.5&code=$code",
            "codecli://pair?host=localhost&code=$code",
            "codecli://pair?host=codecli.example.it",
            "codecli://pair?host=codecli.example.it&code=short",
            "codecli://pair?host=codecli.example.it&code=$code&host=evil.it",
        ).forEach { assertNull(it, PairingLink.parse(it)) }
    }
}
