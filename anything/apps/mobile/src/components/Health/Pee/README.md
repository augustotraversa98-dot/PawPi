# Pee Tracker

A comprehensive pee tracking system for monitoring urination patterns in pets.

## Components

### PeeTrackerModal
Main modal for logging pee entries with two-step flow:
1. Quick choice: "Same as usual" or "Something changed"
2. Detailed form (if needed)

**Features:**
- Quick logging for normal entries
- Detailed form with all health indicators
- Safety warnings for concerning symptoms
- Confirmation feedback

**Fields:**
- Volume: Small, Normal, Large
- Color: Pale, Yellow, Dark, Red/Pink, Other
- Accident in house: Yes/No
- Difficulty peeing: Yes/No
- Pain or crying: Yes/No
- Blood visible: Yes/No
- Increased thirst: Yes/No
- Notes (optional)

## Safety Guidelines

**Concerning Symptoms:**
- Blood visible
- Difficulty peeing
- Pain or crying
- Repeated accidents (2+ in last 3 logs)

**Warning Levels:**
- **Standard**: Blood, repeated accidents
- **Urgent**: Difficulty peeing, pain/crying

**Safety Message:**
"This may be worth discussing with a veterinarian. Seek professional care if your dog seems unable to pee, is painful, or symptoms continue."

## Timeline Integration

Pee logs appear in Today's Timeline with:
- 💧 emoji
- Time stamp
- Volume and color labels
- Notes (if any)
- Accident badge (if applicable)

## Color Coding

- **Blue (#64B5F6)**: Primary pee tracker theme
- **Orange (#FFB74D)**: Standard concern warnings
- **Red (#FF5733)**: Urgent concern warnings (difficulty, pain)
- **Green (sage)**: Normal/healthy indicators

## Accessibility

- Clear visual hierarchy
- Color-coded indicators with emoji fallbacks
- Descriptive labels
- Touch-friendly button sizes
- Scrollable forms for all screen sizes
