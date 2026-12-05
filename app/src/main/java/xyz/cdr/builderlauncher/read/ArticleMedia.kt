package xyz.cdr.builderlauncher.read

object ArticleMedia {
    var player: ArticlePlayer? = null
    var speaker: ReadSpeaker? = null
    var title: String = ""

    fun bind(player: ArticlePlayer, speaker: ReadSpeaker? = null) {
        this.player = player
        if (speaker != null) this.speaker = speaker
    }

    fun note(title: String) {
        this.title = title
    }
}
