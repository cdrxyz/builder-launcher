package xyz.cdr.builderlauncher.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import xyz.cdr.builderlauncher.clock.ClockSound
import xyz.cdr.builderlauncher.data.DayStat
import xyz.cdr.builderlauncher.data.Habit
import xyz.cdr.builderlauncher.data.HabitDraft
import xyz.cdr.builderlauncher.data.HabitKind
import xyz.cdr.builderlauncher.data.HabitMark
import xyz.cdr.builderlauncher.data.Habits
import xyz.cdr.builderlauncher.data.ListReorder
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Line
import xyz.cdr.builderlauncher.ui.theme.LocalTokens
import xyz.cdr.builderlauncher.ui.theme.Paper
import xyz.cdr.builderlauncher.ui.theme.ThemedList
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

@Composable
internal fun HomeLists(
    previewTodos: List<xyz.cdr.builderlauncher.data.LocalItem>,
    leavingIds: Set<String>,
    habits: List<Habit>,
    marks: List<HabitMark>,
    onToggleTodo: (String) -> Unit,
    onOpenTodos: () -> Unit,
    onToggleHabit: (String, Long) -> Unit,
    onOpenHabits: () -> Unit,
    openTodoCount: Int = previewTodos.size,
    homePane: Int = 0,
    onHomePane: (Int) -> Unit = {},
) {
    val zone = java.time.ZoneId.systemDefault()
    val now = System.currentTimeMillis()
    HomeTaskSwipe(
        page = homePane,
        onPage = onHomePane,
        tasks = {
            TodoPreview(
                open = previewTodos,
                onToggle = onToggleTodo,
                leavingIds = leavingIds,
                onMore = onOpenTodos,
                openCount = openTodoCount,
            )
        },
        habits = {
            HabitPreview(
                habits = habits,
                marks = marks,
                now = now,
                zone = zone,
                onToggle = onToggleHabit,
                onMore = onOpenHabits,
            )
        },
    )
}

@Composable
internal fun HabitsHost(
    habits: List<Habit>,
    marks: List<HabitMark>,
    reminders: Boolean,
    sound: ClockSound,
    onReminders: (Boolean) -> Unit,
    onSound: (ClockSound) -> Unit,
    prompt: Char,
    input: String,
    hardware: Boolean,
    onBack: () -> Unit,
    onToggle: (String, Long) -> Unit,
    onDelete: (String) -> Unit,
    onUpdate: (String, HabitDraft) -> Unit,
    onMove: (Int, Int) -> Unit,
    onValue: (String) -> Unit,
    onPick: (Char) -> Unit,
    onClearMode: () -> Unit,
    onSubmit: () -> Unit,
    onSlash: (xyz.cdr.builderlauncher.commands.SlashCommand) -> Unit,
    onHub: () -> Unit,
) {
    var selectedHabitId by remember { mutableStateOf<String?>(null) }
    val selected = selectedHabitId?.let { id -> habits.find { it.id == id } }
    if (selected != null) {
        HabitDetailScreen(
            habit = selected,
            globalReminders = reminders,
            onBack = { selectedHabitId = null },
            onSave = { draft ->
                onUpdate(selected.id, draft)
                selectedHabitId = null
            },
            onDelete = {
                onDelete(selected.id)
                selectedHabitId = null
            },
            modifier = Modifier.fillMaxSize(),
        )
        return
    }
    Column(Modifier.fillMaxSize()) {
        HabitScreen(
            habits = habits,
            marks = marks,
            now = System.currentTimeMillis(),
            zone = java.time.ZoneId.systemDefault(),
            reminders = reminders,
            sound = sound,
            onReminders = onReminders,
            onSound = onSound,
            onBack = onBack,
            onToggle = onToggle,
            onDelete = onDelete,
            onOpen = { selectedHabitId = it.id },
            onMove = onMove,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.height(8.dp))
        CommandBar(
            prompt = prompt,
            value = input,
            hardware = hardware,
            onValue = onValue,
            onPick = onPick,
            onClearMode = onClearMode,
            onSubmit = onSubmit,
            onSlash = onSlash,
            onHub = onHub,
        )
    }
}

@Composable
internal fun HomeTaskSwipe(
    tasks: @Composable () -> Unit,
    habits: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    page: Int? = null,
    onPage: ((Int) -> Unit)? = null,
) {
    var localPage by remember { mutableIntStateOf(0) }
    val activePage = page ?: localPage
    var drag by remember { mutableFloatStateOf(0f) }
    val threshold = 48.dp
    Column(
        modifier.pointerInput(activePage) {
            val px = threshold.toPx()
            detectHorizontalDragGestures(
                onDragEnd = {
                    val next = Habits.pageAfterSwipe(activePage, drag, px)
                    if (onPage != null) onPage(next) else localPage = next
                    drag = 0f
                },
                onDragCancel = { drag = 0f },
                onHorizontalDrag = { change, amount ->
                    drag += amount
                    change.consume()
                },
            )
        },
    ) {
        if (activePage == 0) tasks() else habits()
    }
}

@Composable
internal fun HabitPreview(
    habits: List<Habit>,
    marks: List<HabitMark>,
    now: Long,
    zone: ZoneId,
    onToggle: (String, Long) -> Unit,
    onMore: () -> Unit,
) {
    val doneKeys = remember(marks) {
        marks.asSequence().filter { it.done }.mapTo(HashSet()) { it.id }
    }
    val rows = Habits.ordered(habits).mapNotNull { habit ->
        Habits.openSlot(habit, now, zone)?.let { slot -> habit to slot }
    }.sortedBy { Habits.markId(it.first.id, it.second) in doneKeys }.take(Habits.PREVIEW)
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (rows.isEmpty()) {
            Text(Habits.EMPTY, color = Dim, style = MaterialTheme.typography.bodyMedium)
        }
        rows.forEach { (habit, slot) ->
            HabitLine(
                habit = habit,
                checked = Habits.markId(habit.id, slot) in doneKeys,
                onToggle = { onToggle(habit.id, slot) },
            )
        }
        CaretLink(
            Habits.MORE,
            modifier = Modifier.clickable { onMore() }.padding(vertical = 4.dp),
            color = Dim,
            caretColor = Dim,
        )
    }
}

@Composable
internal fun HabitScreen(
    habits: List<Habit>,
    marks: List<HabitMark>,
    now: Long,
    zone: ZoneId,
    reminders: Boolean,
    sound: ClockSound,
    onReminders: (Boolean) -> Unit,
    onSound: (ClockSound) -> Unit,
    onBack: () -> Unit,
    onToggle: (String, Long) -> Unit,
    onDelete: (String) -> Unit,
    onOpen: (Habit) -> Unit,
    onMove: (Int, Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val ordered = remember(habits) { Habits.ordered(habits) }
    val dayStart = remember(now, zone) { Habits.dayStart(now, zone) }
    val stats = remember(ordered, marks, dayStart, zone) {
        val starts = Habits.recentDayStarts(dayStart, zone = zone)
        Habits.graph(ordered, marks, starts, zone)
    }
    val doneKeys = remember(marks) {
        marks.asSequence().filter { it.done }.mapTo(HashSet()) { it.id }
    }
    val today = stats.lastOrNull()
    var dragFrom by remember { mutableStateOf<Int?>(null) }
    var dragTo by remember { mutableStateOf<Int?>(null) }
    var dragY by remember { mutableFloatStateOf(0f) }
    var rowHeight by remember { mutableFloatStateOf(0f) }
    val liveHabits = rememberUpdatedState(ordered)
    Column(modifier) {
        ScreenHeader(
            title = Habits.TITLE,
            leading = { ScreenBack(onBack = onBack) },
        )
        Spacer(Modifier.height(12.dp))
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState(), enabled = dragFrom == null)) {
            Text("completion", color = Dim, style = MaterialTheme.typography.labelSmall)
            Spacer(Modifier.height(6.dp))
            HabitChart(stats)
            if (today != null) {
                Spacer(Modifier.height(8.dp))
                Text(Habits.dayLabel(today), color = Paper, style = MaterialTheme.typography.bodyMedium)
            }
            Spacer(Modifier.height(16.dp))
            HabitReminderControls(reminders, sound, onReminders, onSound)
            Spacer(Modifier.height(16.dp))
            if (ordered.isEmpty()) {
                Text(Habits.EMPTY, color = Dim, style = MaterialTheme.typography.bodyMedium)
                Spacer(Modifier.height(6.dp))
                Text(Habits.HINT, color = Dim, style = MaterialTheme.typography.bodyMedium)
            } else {
                ThemedList {
                    ordered.forEachIndexed { index, habit ->
                        val slot = Habits.openSlot(habit, now, zone)
                        val lifting = dragFrom == index
                        val stepPx = rowHeight.takeIf { it > 1f } ?: 0f
                        val shift = when {
                            lifting -> dragY
                            dragFrom != null && dragTo != null && stepPx > 0f ->
                                ListReorder.neighborOffset(index, dragFrom!!, dragTo!!, stepPx)
                            else -> 0f
                        }
                        HabitLine(
                            habit = habit,
                            checked = slot != null && Habits.markId(habit.id, slot) in doneKeys,
                            due = slot != null,
                            onToggle = { if (slot != null) onToggle(habit.id, slot) },
                            onDelete = { onDelete(habit.id) },
                            onEdit = { onOpen(habit) },
                            last = index == ordered.lastIndex,
                            modifier = Modifier
                                .zIndex(if (lifting) 1f else 0f)
                                .graphicsLayer { translationY = shift }
                                .onSizeChanged { rowHeight = it.height.toFloat() },
                            bodyModifier = Modifier.pointerInput(habit.id) {
                                detectTapOrLongDrag(
                                    onTap = { onOpen(habit) },
                                    onDragStart = {
                                        if (liveHabits.value.size < 2) return@detectTapOrLongDrag
                                        val i = ListReorder.liveIndex(liveHabits.value) { it.id == habit.id }
                                        if (i < 0) return@detectTapOrLongDrag
                                        dragFrom = i
                                        dragTo = i
                                        dragY = 0f
                                    },
                                    onDrag = { amount ->
                                        if (dragFrom == null) return@detectTapOrLongDrag
                                        dragY += amount
                                        val from = ListReorder.liveIndex(liveHabits.value) { it.id == habit.id }
                                        if (from < 0) return@detectTapOrLongDrag
                                        dragFrom = from
                                        val step = rowHeight.takeIf { it > 1f } ?: return@detectTapOrLongDrag
                                        dragTo = ListReorder.targetIndex(from, dragY, step, liveHabits.value.lastIndex)
                                    },
                                    onDragEnd = {
                                        val active = dragFrom != null
                                        val from = ListReorder.liveIndex(liveHabits.value) { it.id == habit.id }
                                        val to = dragTo?.coerceIn(0, liveHabits.value.lastIndex.coerceAtLeast(0))
                                        dragFrom = null
                                        dragTo = null
                                        dragY = 0f
                                        if (active && from >= 0 && to != null && from != to) {
                                            onMove(from, to)
                                        }
                                    },
                                    onDragCancel = {
                                        dragFrom = null
                                        dragTo = null
                                        dragY = 0f
                                    },
                                )
                            },
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                Text(
                    "Tap a habit for settings. Hold and drag to reorder.",
                    color = Dim,
                    style = MaterialTheme.typography.labelSmall,
                )
            }
        }
    }
}

@Composable
internal fun HabitDetailScreen(
    habit: Habit,
    globalReminders: Boolean,
    onBack: () -> Unit,
    onSave: (HabitDraft) -> Unit,
    onDelete: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val zone = ZoneId.systemDefault()
    val today = remember { LocalDate.now(zone) }
    var name by remember(habit.id) { mutableStateOf(habit.name) }
    var kind by remember(habit.id) { mutableStateOf(habit.kind) }
    var startDate by remember(habit.id) { mutableStateOf(Habits.anchorDate(habit, zone)) }
    var startDateTouched by remember(habit.id) { mutableStateOf(false) }
    var everyMinutes by remember(habit.id) {
        mutableIntStateOf(if (habit.everyMinutes > 0) habit.everyMinutes else 240)
    }
    var primaryMinute by remember(habit.id) {
        mutableIntStateOf(habit.times.firstOrNull() ?: Habits.DEFAULT_MINUTE)
    }
    var timesList by remember(habit.id) {
        mutableStateOf(
            if (habit.times.isNotEmpty()) habit.times.distinct().sorted()
            else listOf(Habits.DEFAULT_MINUTE),
        )
    }
    var addMinute by remember(habit.id) { mutableIntStateOf(19 * 60) }
    var remind by remember(habit.id) { mutableStateOf(habit.remind) }

    Column(modifier) {
        ScreenHeader(
            title = "habit",
            leading = { ScreenBack(onBack = onBack) },
        )
        Spacer(Modifier.height(12.dp))
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            Text("name", color = Dim, style = MaterialTheme.typography.labelSmall)
            Spacer(Modifier.height(6.dp))
            Box(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                if (name.isEmpty()) {
                    Text("habit name", color = Dim, style = MaterialTheme.typography.bodyLarge)
                }
                BasicTextField(
                    value = name,
                    onValueChange = { name = it },
                    singleLine = true,
                    cursorBrush = SolidColor(Accent),
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = Paper),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            HorizontalDivider(color = Line)

            Spacer(Modifier.height(18.dp))
            Text("repeat", color = Dim, style = MaterialTheme.typography.labelSmall)
            val repeatRows = listOf(
                listOf(
                    HabitKind.DAILY to "daily",
                    HabitKind.WEEKLY to "weekly",
                    HabitKind.MONTHLY to "monthly",
                ),
                listOf(
                    HabitKind.YEARLY to "yearly",
                    HabitKind.INTERVAL to "interval",
                    HabitKind.TIMES to "times",
                ),
            )
            repeatRows.forEachIndexed { rowIdx, rowOptions ->
                Row(
                    horizontalArrangement = Arrangement.spacedBy(20.dp),
                    modifier = Modifier.padding(top = if (rowIdx == 0) 8.dp else 4.dp, bottom = if (rowIdx == repeatRows.lastIndex) 8.dp else 4.dp),
                ) {
                    rowOptions.forEach { (option, label) ->
                        Text(
                            label,
                            color = if (kind == option) Accent else Dim,
                            style = MaterialTheme.typography.bodyLarge,
                            modifier = Modifier.clickable {
                                kind = option
                                if (option == HabitKind.TIMES && timesList.size < 2) {
                                    val second = if (primaryMinute == 19 * 60) 8 * 60 else 19 * 60
                                    timesList = listOf(primaryMinute, second).distinct().sorted()
                                }
                            },
                        )
                    }
                }
            }

            Spacer(Modifier.height(14.dp))
            Text("start date", color = Dim, style = MaterialTheme.typography.labelSmall)
            Spacer(Modifier.height(6.dp))
            HabitDatePicker(
                date = startDate,
                today = today,
                kind = kind,
                onDate = {
                    startDate = it
                    startDateTouched = true
                },
            )

            when (kind) {
                HabitKind.DAILY, HabitKind.WEEKLY, HabitKind.MONTHLY, HabitKind.YEARLY -> {
                    Spacer(Modifier.height(14.dp))
                    Text("alarm time", color = Dim, style = MaterialTheme.typography.labelSmall)
                    Spacer(Modifier.height(6.dp))
                    HabitTimePicker(
                        minute = primaryMinute,
                        onMinute = { primaryMinute = it },
                    )
                }
                HabitKind.INTERVAL -> {
                    Spacer(Modifier.height(14.dp))
                    Text("every", color = Dim, style = MaterialTheme.typography.labelSmall)
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(16.dp),
                        modifier = Modifier.padding(top = 8.dp, bottom = 6.dp),
                    ) {
                        Habits.INTERVAL_PRESETS.take(4).forEach { mins ->
                            val label = if (mins % 60 == 0) "${mins / 60}h" else "${mins}m"
                            Text(
                                label,
                                color = if (everyMinutes == mins) Accent else Dim,
                                style = MaterialTheme.typography.bodyLarge,
                                modifier = Modifier.clickable { everyMinutes = mins },
                            )
                        }
                    }
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(16.dp),
                        modifier = Modifier.padding(bottom = 8.dp),
                    ) {
                        Habits.INTERVAL_PRESETS.drop(4).forEach { mins ->
                            val label = if (mins % 60 == 0) "${mins / 60}h" else "${mins}m"
                            Text(
                                label,
                                color = if (everyMinutes == mins) Accent else Dim,
                                style = MaterialTheme.typography.bodyLarge,
                                modifier = Modifier.clickable { everyMinutes = mins },
                            )
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    Text("starting at", color = Dim, style = MaterialTheme.typography.labelSmall)
                    Spacer(Modifier.height(6.dp))
                    HabitTimePicker(
                        minute = primaryMinute,
                        onMinute = { primaryMinute = it },
                    )
                }
                HabitKind.TIMES -> {
                    Spacer(Modifier.height(14.dp))
                    Text("alarm times", color = Dim, style = MaterialTheme.typography.labelSmall)
                    Spacer(Modifier.height(6.dp))
                    timesList.forEach { m ->
                        Row(
                            Modifier.fillMaxWidth().padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                Habits.formatMinute(m),
                                color = Paper,
                                style = MaterialTheme.typography.bodyLarge,
                                modifier = Modifier.weight(1f),
                            )
                            if (timesList.size > 1) {
                                DeleteIcon(
                                    Modifier
                                        .semantics { contentDescription = "remove time" }
                                        .clickable { timesList = timesList.filterNot { it == m } }
                                        .padding(start = 12.dp, top = 4.dp, bottom = 4.dp),
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    Text("add time", color = Dim, style = MaterialTheme.typography.labelSmall)
                    Spacer(Modifier.height(6.dp))
                    HabitTimePicker(
                        minute = addMinute,
                        onMinute = { addMinute = it },
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "+ add ${Habits.formatMinute(addMinute)}",
                        color = Accent,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier
                            .clickable {
                                timesList = (timesList + addMinute).distinct().sorted()
                            }
                            .padding(vertical = 4.dp),
                    )
                }
            }

            Spacer(Modifier.height(18.dp))
            Text("alarm", color = Dim, style = MaterialTheme.typography.labelSmall)
            Row(
                horizontalArrangement = Arrangement.spacedBy(20.dp),
                modifier = Modifier.padding(vertical = 8.dp),
            ) {
                listOf(true to "on", false to "off").forEach { (on, label) ->
                    Text(
                        label,
                        color = if (remind == on) Accent else Dim,
                        style = MaterialTheme.typography.bodyLarge,
                        modifier = Modifier.clickable { remind = on },
                    )
                }
            }
            if (!remind) {
                Text("No alarm for this habit.", color = Dim, style = MaterialTheme.typography.bodyMedium)
            } else if (!globalReminders) {
                Text("Global habit alarms are off.", color = Dim, style = MaterialTheme.typography.bodyMedium)
            }

            Spacer(Modifier.height(24.dp))
            Row(
                horizontalArrangement = Arrangement.spacedBy(24.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(vertical = 8.dp),
            ) {
                val trimmed = name.trim()
                Text(
                    "save",
                    color = if (trimmed.isNotEmpty()) Accent else Dim,
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.clickable(enabled = trimmed.isNotEmpty()) {
                        val finalKind = if (kind == HabitKind.TIMES && timesList.size < 2) HabitKind.DAILY else kind
                        val finalTimes = when (finalKind) {
                            HabitKind.DAILY, HabitKind.WEEKLY, HabitKind.MONTHLY, HabitKind.YEARLY -> listOf(primaryMinute)
                            HabitKind.INTERVAL -> listOf(primaryMinute)
                            HabitKind.TIMES -> timesList.distinct().sorted()
                        }
                        val finalStartDate = when {
                            finalKind == HabitKind.WEEKLY || finalKind == HabitKind.MONTHLY || finalKind == HabitKind.YEARLY -> startDate.toString()
                            startDateTouched || habit.startDate.isNotBlank() -> startDate.toString()
                            else -> ""
                        }
                        onSave(
                            HabitDraft(
                                name = trimmed,
                                kind = finalKind,
                                everyMinutes = if (finalKind == HabitKind.INTERVAL) everyMinutes else 0,
                                times = finalTimes,
                                remind = remind,
                                startDate = finalStartDate,
                            ),
                        )
                    },
                )
                Text(
                    "delete",
                    color = Dim,
                    style = MaterialTheme.typography.bodyLarge,
                    modifier = Modifier.clickable { onDelete() },
                )
            }
        }
    }
}

@Composable
private fun HabitDatePicker(
    date: LocalDate,
    today: LocalDate,
    kind: HabitKind,
    onDate: (LocalDate) -> Unit,
) {
    val label = "${Habits.shortWeekdayName(date.dayOfWeek)}, ${Habits.shortMonthName(date.monthValue)} ${date.dayOfMonth}, ${date.year}"
    val summary = when (kind) {
        HabitKind.WEEKLY -> "Repeats every ${Habits.weekdayName(date.dayOfWeek)}."
        HabitKind.MONTHLY -> "Repeats on the ${Habits.ordinal(date.dayOfMonth)} of each month."
        HabitKind.YEARLY -> "Repeats every ${Habits.shortMonthName(date.monthValue)} ${date.dayOfMonth}."
        HabitKind.DAILY, HabitKind.INTERVAL, HabitKind.TIMES -> "Starts $date."
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, color = Paper, style = MaterialTheme.typography.titleLarge)
        Text(summary, color = Dim, style = MaterialTheme.typography.bodyMedium)
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Text(
                "-1d",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable { onDate(date.minusDays(1)) }.padding(vertical = 4.dp),
            )
            Text(
                "+1d",
                color = Paper,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable { onDate(date.plusDays(1)) }.padding(vertical = 4.dp),
            )
            Text(
                "-1m",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable { onDate(date.minusMonths(1)) }.padding(vertical = 4.dp),
            )
            Text(
                "+1m",
                color = Paper,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable { onDate(date.plusMonths(1)) }.padding(vertical = 4.dp),
            )
            Text(
                "-1y",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable { onDate(date.minusYears(1)) }.padding(vertical = 4.dp),
            )
            Text(
                "+1y",
                color = Paper,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable { onDate(date.plusYears(1)) }.padding(vertical = 4.dp),
            )
        }
        when (kind) {
            HabitKind.WEEKLY -> {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    DayOfWeek.entries.forEach { dow ->
                        Text(
                            Habits.shortWeekdayName(dow),
                            color = if (date.dayOfWeek == dow) Accent else Dim,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.clickable {
                                val next = if (!date.isBefore(today) && !date.isAfter(today.plusDays(6))) {
                                    today.with(TemporalAdjusters.nextOrSame(dow))
                                } else {
                                    date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
                                        .plusDays((dow.value - 1).toLong())
                                }
                                onDate(next)
                            }.padding(vertical = 2.dp),
                        )
                    }
                }
            }
            HabitKind.MONTHLY -> {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    val lastDay = date.lengthOfMonth()
                    listOf(
                        "1st" to date.withDayOfMonth(1),
                        "15th" to date.withDayOfMonth(15),
                        "last" to date.withDayOfMonth(lastDay),
                        "today" to today,
                    ).forEach { (presetLabel, presetDate) ->
                        val active = when (presetLabel) {
                            "1st" -> date.dayOfMonth == 1
                            "15th" -> date.dayOfMonth == 15
                            "last" -> date.dayOfMonth == lastDay
                            else -> date == today
                        }
                        Text(
                            presetLabel,
                            color = if (active) Accent else Dim,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.clickable { onDate(presetDate) }.padding(vertical = 2.dp),
                        )
                    }
                }
            }
            HabitKind.YEARLY -> {
                listOf(1..6, 7..12).forEach { range ->
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        range.forEach { month ->
                            Text(
                                Habits.shortMonthName(month),
                                color = if (date.monthValue == month) Accent else Dim,
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.clickable {
                                    val maxDay = YearMonth.of(date.year, month).lengthOfMonth()
                                    onDate(LocalDate.of(date.year, month, minOf(date.dayOfMonth, maxDay)))
                                }.padding(vertical = 2.dp),
                            )
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    val lastDay = date.lengthOfMonth()
                    listOf(
                        "1st" to date.withDayOfMonth(1),
                        "15th" to date.withDayOfMonth(15),
                        "last" to date.withDayOfMonth(lastDay),
                        "today" to today,
                    ).forEach { (presetLabel, presetDate) ->
                        Text(
                            presetLabel,
                            color = if (date == presetDate) Accent else Dim,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.clickable { onDate(presetDate) }.padding(vertical = 2.dp),
                        )
                    }
                }
            }
            HabitKind.DAILY, HabitKind.INTERVAL, HabitKind.TIMES -> {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    listOf(
                        "today" to today,
                        "+1d" to today.plusDays(1),
                        "+1w" to today.plusWeeks(1),
                    ).forEach { (presetLabel, presetDate) ->
                        Text(
                            presetLabel,
                            color = if (date == presetDate) Accent else Dim,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.clickable { onDate(presetDate) }.padding(vertical = 2.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun HabitTimePicker(
    minute: Int,
    onMinute: (Int) -> Unit,
) {
    val clamped = minute.coerceIn(0, Habits.DAY_MINUTES - 1)
    val h24 = clamped / 60
    val m = clamped % 60
    val isPm = h24 >= 12
    val shift = { delta: Int ->
        val next = (clamped + delta).mod(Habits.DAY_MINUTES)
        onMinute(next)
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            Habits.formatMinute(clamped),
            color = Paper,
            style = MaterialTheme.typography.titleLarge,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(
                "-1h",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable { shift(-60) }.padding(vertical = 4.dp),
            )
            Text(
                "+1h",
                color = Paper,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable { shift(60) }.padding(vertical = 4.dp),
            )
            Text(
                "-15m",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable { shift(-15) }.padding(vertical = 4.dp),
            )
            Text(
                "+15m",
                color = Paper,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable { shift(15) }.padding(vertical = 4.dp),
            )
            Text(
                if (isPm) "am" else "pm",
                color = Accent,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.clickable {
                    val toggledHour = if (isPm) h24 - 12 else h24 + 12
                    onMinute(toggledHour * 60 + m)
                }.padding(vertical = 4.dp),
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Habits.TIME_PRESETS.forEach { preset ->
                val label = if (preset == 12 * 60) "noon" else Habits.formatMinute(preset)
                Text(
                    label,
                    color = if (clamped == preset) Accent else Dim,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.clickable { onMinute(preset) }.padding(vertical = 2.dp),
                )
            }
        }
    }
}

@Composable
internal fun HabitReminderControls(
    reminders: Boolean,
    sound: ClockSound,
    onReminders: (Boolean) -> Unit,
    onSound: (ClockSound) -> Unit,
) {
    Text("alarms", color = Dim, style = MaterialTheme.typography.labelSmall)
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
        listOf(true to "on", false to "off").forEach { (on, label) ->
            Text(
                label,
                color = if (reminders == on) Accent else Dim,
                modifier = Modifier.clickable { onReminders(on) },
            )
        }
    }
    Text("tone", color = Dim, style = MaterialTheme.typography.labelSmall)
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
        ClockSound.entries.take(3).forEach { tone ->
            Text(
                tone.label,
                color = if (sound == tone) Accent else Dim,
                modifier = Modifier.clickable { onSound(tone) },
            )
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(bottom = 8.dp)) {
        ClockSound.entries.drop(3).forEach { tone ->
            Text(
                tone.label,
                color = if (sound == tone) Accent else Dim,
                modifier = Modifier.clickable { onSound(tone) },
            )
        }
    }
    Text(
        if (reminders) "A reminder plays ${sound.label} when a slot is due." else "Habits stay on the list. No reminder.",
        color = Dim,
        style = MaterialTheme.typography.bodyMedium,
    )
}

@Composable
internal fun HabitLine(
    habit: Habit,
    checked: Boolean,
    onToggle: () -> Unit,
    due: Boolean = true,
    onDelete: (() -> Unit)? = null,
    onEdit: (() -> Unit)? = null,
    last: Boolean = false,
    modifier: Modifier = Modifier,
    bodyModifier: Modifier = Modifier,
) {
    val bodyInteraction = if (bodyModifier !== Modifier) {
        bodyModifier
    } else {
        Modifier.clickable { if (onEdit != null) onEdit() else onToggle() }
    }
    Row(
        modifier.fillMaxWidth().padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TaskCheckIcon(
            checked = checked,
            modifier = Modifier
                .graphicsLayer { alpha = if (due) 1f else 0.35f }
                .semantics {
                    contentDescription = when {
                        !due -> "not due today"
                        checked -> "reopen habit"
                        else -> "check habit"
                    }
                }
                .clickable(enabled = due) { onToggle() }
                .padding(end = 12.dp, top = 6.dp, bottom = 6.dp),
        )
        Column(
            Modifier
                .weight(1f)
                .then(bodyInteraction)
                .semantics { if (onEdit != null) contentDescription = "habit settings" }
                .padding(vertical = 6.dp),
        ) {
            Text(
                habit.name,
                color = if (checked) Dim else Paper,
                style = MaterialTheme.typography.bodyLarge.copy(
                    textDecoration = if (checked) TextDecoration.LineThrough else TextDecoration.None,
                ),
            )
            Text(Habits.scheduleLabel(habit), color = Dim, style = MaterialTheme.typography.labelSmall)
        }
        if (onDelete != null) {
            DeleteIcon(
                Modifier
                    .semantics { contentDescription = "delete habit" }
                    .clickable { onDelete() }
                    .padding(start = 12.dp, top = 6.dp, bottom = 6.dp),
            )
        }
    }
    if (!last && onDelete != null) Spacer(Modifier.height(0.dp))
}

@Composable
internal fun HabitChart(stats: List<DayStat>) {
    val max = stats.maxOfOrNull { it.completed }?.coerceAtLeast(1) ?: 1
    val accent = Accent
    val radiusDp = LocalTokens.current.chartRadius
    val description = stats.lastOrNull()?.let { "habits chart ${Habits.dayLabel(it)}" } ?: "habits chart"
    Canvas(
        Modifier
            .fillMaxWidth()
            .height(72.dp)
            .semantics { contentDescription = description },
    ) {
        if (stats.isEmpty()) return@Canvas
        val radius = radiusDp.toPx()
        val gap = if (stats.size > 10) 2.dp.toPx() else 6.dp.toPx()
        val barWidth = ((size.width - gap * (stats.size - 1)) / stats.size).coerceAtLeast(2.dp.toPx())
        stats.forEachIndexed { index, stat ->
            val x = index * (barWidth + gap)
            val h = (stat.completed.toFloat() / max.toFloat()) * size.height
            if (h > 0f) {
                drawRoundRect(
                    color = accent,
                    topLeft = Offset(x, size.height - h),
                    size = Size(barWidth, h),
                    cornerRadius = CornerRadius(radius, radius),
                )
            }
        }
    }
}
