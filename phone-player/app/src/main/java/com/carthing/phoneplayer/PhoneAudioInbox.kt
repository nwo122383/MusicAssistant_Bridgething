package com.carthing.phoneplayer

import io.music_assistant.sendspin.api.Frame
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ReceiveChannel
import kotlinx.coroutines.withTimeout
import java.io.IOException

/** Bounded network handoff, separate from the player's timed audio buffer. */
internal class PhoneAudioInbox(
    capacity: Int = 64,
    private val waitMillis: Long = 10_000,
) {
    private val frames = Channel<Frame>(capacity)
    val inbound: ReceiveChannel<Frame> get() = frames

    suspend fun accept(frame: Frame) {
        val valid = when (frame) {
            is Frame.Text -> frame.text.length <= 65_536
            is Frame.Binary -> frame.bytes.size <= 2_097_152
        }
        if (!valid) throw IOException("Phone audio message exceeded its limit")
        // Suspend the socket reader so a startup burst applies TCP backpressure,
        // rather than repeatedly disconnecting an otherwise healthy connection.
        withTimeout(waitMillis) { frames.send(frame) }
    }

    fun fail(error: Throwable) { frames.close(error) }
    fun cancel() { frames.cancel() }
}
