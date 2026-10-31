import {Box, Flex, Heading, HStack, Text, Tooltip, usePrefersReducedMotion} from '@chakra-ui/react';
import {Check} from 'react-feather';
import {Streak} from './api';
import {tones} from './palette';

export const Flame = () => (
  <svg width='38' height='48' viewBox='0 0 32 44' fill='none' aria-hidden='true'>
    <path d='M17 2c2 11-7 13-5 21 3-2 5-6 5-10 7 7 13 13 11 21-1 5-5 8-10 9 4-6 1-11-2-15-1 7-7 9-4 15C-3 38-1 28 7 17c0 6 2 7 3 8C7 14 16 12 17 2Z'
      stroke={tones.amber} strokeWidth='1.7' strokeLinejoin='round' />
  </svg>
);
export const StreakSummary = ({streak}: {streak: Streak}) => {
  const reduceMotion = usePrefersReducedMotion();
  const today = new Date(`${streak.today}T12:00:00Z`);
  const monday = new Date(today);
  monday.setUTCDate(today.getUTCDate() - (today.getUTCDay() + 6) % 7);
  const week = Array.from({length: 7}, (_, index) => {
    const date = new Date(monday);
    date.setUTCDate(monday.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    return {date: key, label: ['M', 'T', 'W', 'T', 'F', 'S', 'S'][index], day: streak.calendar.find(d => d.date === key)};
  });
  return (
    <Box as='section' aria-label='Workout streak' py='7'>
      <Flex justify='space-between' align='center' gap='4' flexWrap='wrap'>
        <HStack spacing='4'>
          <Flame />
          <Box>
            <HStack align='baseline' spacing='2'>
              <Heading size='2xl'>{streak.current}</Heading>
              <Text fontSize='xl' color={tones.label}>days</Text>
            </HStack>
            <Text color={tones.label}>Current streak</Text>
          </Box>
        </HStack>
        <Box textAlign='right'>
          <Text color={tones.muted} fontSize='sm'>Longest streak</Text>
          <Text fontSize='xl' fontWeight='semibold'>{streak.longest} <Box as='span' color={tones.muted} fontSize='sm'>days</Box></Text>
        </Box>
      </Flex>
      <Text color={tones.date} mt='4'>{streak.todayLogged ? 'Today is logged. Keep your rhythm.' : 'Today still to log'}</Text>
      <Flex gap='2' justify='space-between' mt='5' maxWidth='460px'>
        {week.map(({date, label, day}) => (
          <Tooltip key={date} label={`${date}${day?.logged ? ' · Workout logged' : day?.imported ? ' · Imported streak day' : ''}`}>
            <Box textAlign='center' aria-label={`${date}: ${day?.logged ? 'logged' : day?.imported ? 'imported' : 'not logged'}`}>
              <Text fontSize='xs' mb='2' color={date === streak.today ? tones.amber : tones.label}>{label}</Text>
              <Flex width='32px' height='32px' borderRadius='50%' justify='center' align='center'
                border='1px solid' borderColor={date === streak.today ? tones.amber : tones.border}
                bg={day?.logged ? 'rgba(90,158,208,0.28)' : 'transparent'}>
                {day?.logged ? <Check size={17} color={tones.blue} /> : day?.imported ? <Box width='7px' height='7px' bg={tones.blue} borderRadius='50%' /> : null}
              </Flex>
            </Box>
          </Tooltip>
        ))}
      </Flex>
      <Box mt='6' maxWidth='460px'>
        <Box height='4px' bg='whiteAlpha.100' borderRadius='2px' overflow='hidden'
          role='progressbar' aria-label={`Progress to ${streak.nextMilestone} days`} aria-valuemin={streak.nextMilestone - 100}
          aria-valuemax={streak.nextMilestone} aria-valuenow={streak.current}>
          <Box height='100%' bg={tones.amber} width={`${streak.current % 100}%`}
            transition={reduceMotion ? undefined : 'width 500ms ease-out'} />
        </Box>
        <Text color={tones.muted} fontSize='sm' mt='2'>{streak.nextMilestone - streak.current} days to {streak.nextMilestone}</Text>
      </Box>
    </Box>
  );
};
