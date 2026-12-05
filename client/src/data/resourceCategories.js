import {
  IconLeaf, IconWind, IconBrain, IconSparkles, IconHeartHandshake, IconMapPin, IconUsersGroup, IconPlayerPlay,
} from '@tabler/icons-react';

// The eight Wellness Resources categories. `name` must match Resource.category
// in the database (and CATEGORIES in server/resourceHub.js).
export const RESOURCE_CATEGORIES = [
  {
    slug: 'self-care', name: 'Self-Care & Wellness', Icon: IconLeaf,
    description: 'Discover simple ways to take care of yourself, develop healthy habits, and improve your everyday well-being.',
    intro: 'Small, realistic habits for sleep, stress, mindfulness and balance: the everyday basics that help you feel steadier.',
    accent: '#C2702E', soft: '#FDF1E4',
  },
  {
    slug: 'coping-skills', name: 'Coping Skills', Icon: IconWind,
    description: 'Explore practical techniques that may help you manage difficult emotions and stressful situations.',
    intro: 'Breathing, grounding, relaxation and journaling techniques you can use in the moment, wherever you are.',
    accent: '#1F7A6B', soft: '#E3F4EF',
  },
  {
    slug: 'understanding', name: 'Understanding Mental Health', Icon: IconBrain,
    description: 'Learn more about mental health, emotional experiences, and common challenges.',
    intro: 'Clear, stigma-free explanations of anxiety, depression, stress, loneliness and more, and when extra support may help.',
    accent: '#5B57B8', soft: '#ECEBFA',
  },
  {
    slug: 'stories-of-hope', name: 'Stories of Hope', Icon: IconSparkles,
    description: 'Read inspiring stories, positive messages, and experiences that remind people they are not alone.',
    intro: 'Real stories shared publicly with permission, plus gentle reminders from the OpenUp team. We never invent testimonials.',
    accent: '#B44D72', soft: '#FBE9EF',
  },
  {
    slug: 'family-friends', name: 'For Family & Friends', Icon: IconHeartHandshake,
    description: 'Learn how to understand, listen to, and support someone experiencing emotional difficulties.',
    intro: 'How to listen, what to say, which signs to watch for, and how to help someone you care about find support.',
    accent: '#C4513A', soft: '#FCECE6',
  },
  {
    slug: 'find-support', name: 'Find Mental Health Support', Icon: IconMapPin,
    description: 'Discover mental health professionals, facilities, organizations, and support services in the Philippines.',
    intro: 'Verified hotlines, hospitals, clinics and online services, with the source and verification date of every listing.',
    accent: '#2F6FA8', soft: '#E6F0FA',
  },
  {
    slug: 'community', name: 'Community & Activities', Icon: IconUsersGroup,
    description: 'Discover activities, campaigns, and opportunities that encourage mental health awareness and community support.',
    intro: 'Awareness campaigns, group sessions, volunteer opportunities and ideas for wellness activities in your barangay.',
    accent: '#4E8A2E', soft: '#EBF5E3',
  },
  {
    slug: 'videos-audio', name: 'Videos & Audio', Icon: IconPlayerPlay,
    description: 'Watch and listen to helpful mental health discussions, educational talks, and encouraging messages.',
    intro: 'Guided breathing and grounding with optional voice cues, plus educational videos and audio from trusted sources.',
    accent: '#3E4C8F', soft: '#E8EBF7',
  },
];

export const categoryBySlug = (slug) => RESOURCE_CATEGORIES.find((c) => c.slug === slug);
export const categoryByName = (name) => RESOURCE_CATEGORIES.find((c) => c.name === name);
