# Walk, Activity, and Mobility Tracker

A comprehensive walk tracking, mobility monitoring, and social walk scheduling system for monitoring physical activity and joint health.

## Components

### WalkActivityModal
Main modal with four-step flow:
1. Quick choice screen: Start walk, Log walk manually, Schedule social walk, Log mobility issue
2. Walk log form (if manual)
3. Mobility check form
4. Social walk scheduling form

**Features:**
- Quick walk start (for real-time tracking)
- Manual walk logging
- Mobility issue tracking with safety warnings
- Social walk scheduling with nearby pet invitations
- Photo-free design (focuses on metrics and observations)
- Confirmation feedback
- Mobility warnings when concerns are detected

## Walk Log Fields

| Field | Type | Options | Note |
|-------|------|---------|------|
| Duration | Number | Minutes | User input |
| Distance | Number | Miles | User input |
| Pace | Enum | Relaxed, Normal, Active | Button selection |
| Energy after | Enum | Low, Normal, High | Button selection |
| Potty events - Poo | Number | 0, 1, 2, 3 | Tap counter |
| Potty events - Pee | Number | 0, 1, 2, 3 | Tap counter |
| Route | String | Optional | Text input |
| Location | String | Optional | Text input |
| Notes | String | Optional | Multi-line text input |

## Mobility Check Fields

| Field | Type | Options | Safety Flag |
|-------|------|---------|-------------|
| Limping | Boolean | Yes, No | ⚠️ Warning |
| Stiffness | Boolean | Yes, No | 📝 Note |
| Difficulty standing | Boolean | Yes, No | ⚠️ Warning |
| Difficulty with stairs/jumping | Boolean | Yes, No | ⚠️ Warning |
| Pain signs | Boolean | Yes, No | ⚠️ Warning |
| Notes | String | Optional | - |

## Social Walk Fields

| Field | Type | Options | Note |
|-------|------|---------|------|
| Date | String | YYYY-MM-DD | Text input (future: date picker) |
| Time | String | e.g., "10:00 AM" | Text input (future: time picker) |
| Meeting location | String | Required | Text input (future: map picker) |
| Duration | Number | Minutes | Numeric input |
| Pace | Enum | Relaxed, Normal, Active | Button selection |
| Visibility | Enum | Friends only, Nearby pets | Button selection |
| Max pets | Number | 3, 5, 8, 10 | Button selection |
| Notes | String | Optional | Multi-line text input |

## Safety Guidelines

**Mobility Concerns:**
If any of these are logged:
- Limping
- Pain signs
- Sudden mobility change (new issue after recent normal check)
- Difficulty moving (standing, stairs, jumping)

**Warning Message:**
"This change may be worth monitoring. Contact your vet if it continues, worsens, or your dog seems painful."

**Warning Level:**
- Standard (orange): All mobility concerns use the same warning level
- No urgent tier for mobility (unlike vomit tracker)

## Timeline Integration

**Walk logs appear in Today's Timeline:**
- 🚶 emoji
- Time stamp
- Duration, distance, pace (e.g., "25 min • 1.2 mi • 🐕 Normal")
- Energy after (e.g., "⚡ high energy after")
- Potty events (e.g., "1 💩, 2 💦")
- Location/route (if provided)
- Notes (if provided)

**Mobility checks appear in Today's Timeline:**
- 🦴 emoji
- Time stamp
- Issues summary (e.g., "stiffness, limping") or "All movement normal"
- Notes (if provided)

## Color Coding

- **Coral (#FF6F61)**: Primary walk/activity theme
- **Light Blue (#64B5F6)**: Social walk theme
- **Orange (#FFB74D)**: Mobility warnings
- **Brown (#8D6E63)**: Poo events
- **Blue (#42A5F5)**: Pee events
- **Green (sage)**: Normal/healthy indicators
- **Purple (#9575CD)**: Relaxed pace
- **Red (coral)**: Active pace

## Accessibility

- Clear visual hierarchy
- Color-coded pace/energy indicators with emoji fallbacks
- Descriptive labels for all fields
- Touch-friendly button sizes (especially potty event counters)
- Scrollable forms for all screen sizes
- Yes/No toggle buttons for mobility checks

## Pace Indicators

| Pace | Emoji | Color | Note |
|------|-------|-------|------|
| Relaxed | 🐢 | Purple (#9575CD) | Leisurely stroll |
| Normal | 🐕 | Blue (#42A5F5) | Standard walking pace |
| Active | 🏃 | Coral (#FF6F61) | Brisk walk or light jog |

## Energy Indicators

| Energy | Emoji | Color | Note |
|--------|-------|-------|------|
| Low | 😴 | Orange (#FFB74D) | Tired after walk |
| Normal | 😊 | Sage (#A7BFA3) | Normal energy level |
| High | ⚡ | Coral (#FF6F61) | Energized and ready for more |

## Integration with Other Trackers

- **Poo Tracker**: Potty events link to poo logs
- **Pee Tracker**: Potty events link to pee logs
- **Food Tracker**: Monitor relationship between meals and walk energy
- **Vet Visits**: Include walk frequency and mobility in vet reports
- **Social Feed**: Share walk routes and social walk invitations

## Future Enhancements

1. **Walk Streaks**: Track consecutive days with walks
2. **Badge System**: Earn badges for walk milestones
3. **Leaderboards**: Compare walk stats with friends
4. **Route Sharing**: Share favorite routes with community
5. **Walk Challenges**: Join community walking challenges
6. **Weather Alerts**: Get notified of good walking weather
7. **Breed-Specific Goals**: Suggest walk duration based on breed
8. **Age-Adjusted Recommendations**: Adjust goals for senior dogs
9. **Joint Health Monitoring**: Correlate mobility issues with walk intensity
10. **Rehabilitation Tracking**: Monitor recovery progress after injury

## Social Walk Visibility Options

| Option | Description |
|--------|-------------|
| **Friends only** | Only visible to your connected friends |
| **Nearby pets** | Visible to all pets within a certain radius (e.g., 5 miles) |

## Max Pets Options

3, 5, 8, or 10 pets (including host)

Smaller groups (3-5) for better control and socialization
Larger groups (8-10) for park meetups and social events
