package com.carthing.phoneplayer

import io.music_assistant.sendspin.api.Frame
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class PhoneAudioInboxTest {
    @Test fun startupBurstWaitsForRoomWithoutDroppingOrReorderingMessages() = runBlocking {
        withTimeout(5_000) {
            val inbox = PhoneAudioInbox()
            repeat(64) { inbox.accept(Frame.Text("$it")) }
            val overflow = async(start = CoroutineStart.UNDISPATCHED) { inbox.accept(Frame.Text("64")) }
            assertFalse(overflow.isCompleted)
            assertEquals("0", (inbox.inbound.receive() as Frame.Text).text)
            overflow.await()
            repeat(64) { assertEquals("${it + 1}", (inbox.inbound.receive() as Frame.Text).text) }
            inbox.cancel()
        }
    }

    @Test fun completeStallHasABoundedTimeout() = runBlocking {
        val inbox = PhoneAudioInbox(capacity = 1, waitMillis = 30)
        inbox.accept(Frame.Text("first"))
        try {
            inbox.accept(Frame.Text("second"))
            fail("Stalled reader must time out")
        } catch (_: TimeoutCancellationException) {
            assertEquals("first", (inbox.inbound.receive() as Frame.Text).text)
        } finally { inbox.cancel() }
    }

    @Test fun stoppingTheReceiverUnblocksAWaitingSocketReader() = runBlocking {
        withTimeout(5_000) {
            val inbox = PhoneAudioInbox(capacity = 1)
            inbox.accept(Frame.Text("first"))
            val waiting = async(start = CoroutineStart.UNDISPATCHED) {
                try { inbox.accept(Frame.Text("second")); false }
                catch (_: CancellationException) { true }
            }
            assertFalse(waiting.isCompleted)
            inbox.cancel()
            assertTrue(waiting.await())
            assertTrue(inbox.inbound.receiveCatching().isClosed)
        }
    }

    @Test fun oversizedMessagesAreStillRejected() = runBlocking {
        val inbox = PhoneAudioInbox()
        try {
            for (frame in listOf(Frame.Text("x".repeat(65_537)), Frame.Binary(ByteArray(2_097_153)))) {
                try { inbox.accept(frame); fail("Oversized frame accepted") }
                catch (_: IOException) { }
            }
        } finally { inbox.cancel() }
    }

    @Test fun binaryAndControlMessagesShareTheSameOrderedHandoff() = runBlocking {
        val inbox = PhoneAudioInbox()
        val audio = Frame.Binary(byteArrayOf(1, 2, 3))
        inbox.accept(Frame.Text("stream/start"))
        inbox.accept(audio)
        assertEquals("stream/start", (inbox.inbound.receive() as Frame.Text).text)
        assertSame(audio, inbox.inbound.receive())
        val failure = IOException("Disconnected")
        inbox.fail(failure)
        assertSame(failure, inbox.inbound.receiveCatching().exceptionOrNull())
    }
}
