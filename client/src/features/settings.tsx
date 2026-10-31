import React from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Box, Flex, Heading, HStack, Select, SimpleGrid, Spinner, Text, Tooltip} from '@chakra-ui/react';
import {ArrowLeft} from 'react-feather';
import {dateInZone, navigate, Profile, request, Streak} from './api';
import {Action, ErrorNotice, Field, Page, Quiet, SectionTitle} from './ui';
import {tones} from './palette';
import {useFeedback} from './feedback';
import {PhoneAppSettings} from './pwa';

export const Settings = ({user}: {user: Profile}) => {
  const [timezone, setTimezone] = React.useState(user.timezone);
  const [days, setDays] = React.useState(user.streakAnchor?.days.toString() || '');
  const [date, setDate] = React.useState(user.streakAnchor?.date || dateInZone(new Date(), user.timezone));
  const queryClient = useQueryClient();
  const toast = useFeedback();
  const streak = useQuery({queryKey: ['streak'], queryFn: () => request<Streak>('/streak')});
  const update = useMutation({mutationFn: () => request<Profile>('/settings', 'PUT', {
    timezone, streakAnchor: days ? {days: Number(days), date} : null,
  }), onSuccess: async () => {await queryClient.invalidateQueries(); toast({title: 'Settings saved', status: 'success'});}});
  return <Page narrow>
    <Quiet px='0' leftIcon={<ArrowLeft size={18} />} onClick={() => navigate('/workouts')}>Workouts</Quiet>
    <Heading size='xl' mt='4'>Your settings</Heading>
    <Box my='8'><SectionTitle>Calendar timezone</SectionTitle>
      <Text color={tones.muted} mt='3' mb='4'>Your streak counts each calendar day once in this timezone, including across daylight saving changes.</Text>
      <Select aria-label='Calendar timezone' value={timezone} onChange={event => setTimezone(event.target.value)} borderRadius='4px' borderColor={tones.border}>
        {[...new Set([user.timezone, 'Europe/Stockholm', 'Europe/London', 'Europe/Berlin', 'UTC', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Australia/Sydney'])].map(zone => <option key={zone} value={zone}>{zone}</option>)}
      </Select>
    </Box>
    <Box borderTop='1px solid' borderColor={tones.border} pt='7'>
      <SectionTitle>Bring your streak with you</SectionTitle>
      <Text color={tones.muted} mt='3'>Enter the exact number of consecutive days you had reached, and the last date included in that count. New training days continue from there.</Text>
      <Text color={tones.date} mt='3' fontSize='sm'>For example: 100 days as of yesterday. Two workouts today would bring it to 101, not 102.</Text>
      <SimpleGrid columns={{base: 1, sm: 2}} gap='6' mt='6'>
        <Field label='Existing streak · days' type='number' min='1' max='50000' inputMode='numeric' placeholder='e.g. 100' value={days} onChange={event => setDays(event.target.value)} />
        <Field label='Last date included' type='date' max={dateInZone(new Date(), timezone)} value={date} onChange={event => setDate(event.target.value)} />
      </SimpleGrid>
      <Text color={tones.muted} mt='4' fontSize='sm'>This imports a streak only; it does not invent past workout sessions. Leave days empty to remove an imported streak.</Text>
    </Box>
    {update.isError && <ErrorNotice error={update.error} />}
    <Action mt='7' onClick={() => update.mutate()} isLoading={update.isPending}>Save settings</Action>
    <PhoneAppSettings />
    <Box mt='10' borderTop='1px solid' borderColor={tones.border} pt='6'>
      <SectionTitle>Activity calendar</SectionTitle>
      <Text color={tones.muted} mt='2' fontSize='sm'>Last 35 days. Filled: logged workout. Small dot: imported streak.</Text>
      {streak.isLoading ? <Spinner mt='5' /> : streak.isError ? <ErrorNotice error={streak.error} /> : <>
        <Flex gap='6px' flexWrap='wrap' mt='5' maxWidth='390px'>
          {streak.data?.calendar.map(day => <Tooltip key={day.date} label={`${day.date} · ${day.logged ? 'Workout logged' : day.imported ? 'Imported streak' : 'No workout'}`}>
            <Flex width='44px' height='44px' align='center' justify='center' border='1px solid' borderColor={tones.border}
              bg={day.logged ? 'rgba(90,158,208,.28)' : 'transparent'} borderRadius='3px'
              aria-label={`${day.date}: ${day.logged ? 'logged' : day.imported ? 'imported' : 'no workout'}`}>
              <Text fontSize='xs' color={day.logged ? tones.heading : tones.muted}>{day.date.slice(-2)}</Text>
              {day.imported && <Box width='4px' height='4px' bg={tones.blue} borderRadius='50%' ml='1' />}
            </Flex>
          </Tooltip>)}
        </Flex>
        <HStack mt='5' spacing='6'><Text color={tones.muted}>{streak.data?.activeDays} logged days</Text><Text color={tones.muted}>{streak.data?.completedSessions} completed sessions</Text></HStack>
      </>}
    </Box>
  </Page>;
};
