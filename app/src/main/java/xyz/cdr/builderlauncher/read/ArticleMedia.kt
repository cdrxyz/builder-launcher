package xyz.cdr.builderlauncher.read

import android.content.Context

object ArticleMedia {
    @Volatile var player: ArticlePlayer? = null
    @Volatile var speaker: ReadSpeaker? = null
    @Volatile var title: String = ""

    fun obtain(context: Context): ArticlePlayer {
        player?.let { return it }
        return synchronized(this) {
            player ?: ArticlePlayer(context.applicationContext).also { player = it }
        }
    }

    fun bind(player: ArticlePlayer, speaker: ReadSpeaker? = null) {
        this.player = player
        if (speaker != null) this.speaker = speaker
    }

    fun note(title: String) {
        this.title = title
    }
}
